/**
 * Last validated: 2026-06-15
 * Status: Active
 */
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import { FORM_DRAFT_IDS, peekFormDraft } from "@shared/lib/storage/formDrafts";
import {
  useCallback,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toIntOrNull } from "@sergeant/dualwrite-core";
import { useToast } from "@shared/hooks/useToast";
import { digestKeys } from "@shared/lib/api/queryKeys";
import {
  cloneMealsForCopy,
  moveLogEntry,
  todayISODate,
  type MealTypeId,
} from "@sergeant/nutrition-domain";
import { useDeviceDay } from "@shared/hooks/useDeviceDayKey";
import {
  ANALYTICS_EVENTS,
  trackEvent,
} from "../../../core/observability/analytics";
import { readSignalContext } from "../../../core/observability/valueSignalAttribution";
import {
  NUTRITION_LOG_KEY,
  loadNutritionLog,
  persistNutritionLog,
  extractMealSnapshots,
  peekNutritionDualWriteState,
  addLogEntry,
  removeLogEntry,
  updateLogEntry,
  duplicatePreviousDayMeals,
  mergeNutritionLogs,
  normalizeNutritionLog,
  trimLogOldestDays,
  type Meal,
  type NutritionDay,
  type NutritionLog,
} from "../lib/nutritionStorage";
import {
  diffNutritionDualWriteOps,
  nutritionDualWriteIdle,
  getNutritionDualWriteUserId,
  triggerNutritionDualWrite,
} from "../lib/sqliteWriter/index";
import { deleteMealThumbnail, gcMealThumbnails } from "../lib/mealPhotoStorage";
import { getCachedNutritionSqliteState } from "../lib/sqliteReader";
import { clearMealMoment, recordMealMoment } from "../lib/mealMoments";
import { useNutritionSqliteReadTick } from "../lib/sqliteReadGate";

/**
 * Collect all meal IDs present in a log.
 */
function collectMealIds(log: NutritionLog): Set<string> {
  const out = new Set<string>();
  for (const day of Object.values(log || {}) as NutritionDay[]) {
    const meals = Array.isArray(day?.meals) ? day.meals : [];
    for (const m of meals) {
      const id = m?.id;
      if (id) out.add(String(id));
    }
  }
  return out;
}

/**
 * Hook for managing the nutrition log and selected date.
 *
 * Stage 8 PR #057n-tombstone: state is initialised from the SQLite
 * warm cache (empty `{}` until `useNutritionSqliteReadBoot` finishes)
 * and re-overlaid whenever the cache ticks. Mutations call
 * `persistNutritionLog`, which now triggers the dual-write
 * orchestrator instead of writing to LS.
 */
export function useNutritionLog(scope: "today" | "selected" = "selected") {
  const queryClient = useQueryClient();
  const toast = useToast();
  const sqliteCacheTick = useNutritionSqliteReadTick();
  const [nutritionLog, setNutritionLog] = useSqliteTickOverlay<NutritionLog>(
    sqliteCacheTick,
    () => {
      const cache = getCachedNutritionSqliteState();
      return cache.refreshedAt === null ? undefined : cache.log;
    },
    () => loadNutritionLog(NUTRITION_LOG_KEY),
  );
  // ADR-0078: активний день журналу — день ПРИСТРОЮ, не Kyiv. Це і є ключ,
  // під яким запис лягає в лог, тож усе, що читає "сьогодні" з того самого
  // логу (LogCard, Dashboard, quick-chips), мусить рахувати той самий день.
  //
  // AI-CONTEXT: день не заморожується на момент монтування. PWA лишають
  // відкритою через північ, і заморожений `selectedDate` клав ранковий
  // сніданок у вчорашній день, а дашборд (він рахує "сьогодні" щоренду)
  // показував "0 прийомів". Тому стан — це ЯВНИЙ вибір користувача
  // (`pickedDate`), а коли вибору нема (`null`), активний день іде за
  // `useDeviceDayKey()`, який сам перевертається на межі доби (таймер +
  // `visibilitychange`). Явно обраний день (стрілки, пошук, deep-link) не
  // чіпаємо. Вибір "сьогодні" теж зберігається як `null` — це "стежити за
  // сьогодні", а не прибити вчорашню дату після півночі.
  const { dayKey: deviceDay, refresh: refreshDeviceDay } = useDeviceDay();
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  // Огляд показує сьогодні. Вибір у Журналі пам'ятаємо для повернення,
  // але він не має змінювати день запису чи джерело «Як учора» на Огляді.
  const activePick = scope === "today" ? null : pickedDate;
  const selectedDate = activePick ?? deviceDay;
  const setSelectedDate: Dispatch<SetStateAction<string>> = useCallback(
    (next) => {
      setPickedDate((prev) => {
        const today = todayISODate();
        const value = typeof next === "function" ? next(prev ?? today) : next;
        return value === today ? null : value;
      });
    },
    [],
  );
  // День, під яким запис ляже ЗАРАЗ. Таймер і `visibilitychange` не
  // гарантовані (ноутбук проспав ніч), тож `selectedDate` зі стану може
  // відставати від годинника; запис і «Скасувати» мусять іти з ОДНОГО
  // значення — цього. Без явного вибору це сьогодні за годинником.
  const getActiveDate = useCallback(
    () => activePick ?? todayISODate(),
    [activePick],
  );
  // Відкритий аркуш із недописаним прийомом переживає замок застосунку
  // (sec-13): чернетку лишив `useMealLockDraft`, аркуш його відновить.
  const [addMealSheetOpen, setAddMealSheetOpen] = useState(
    () => peekFormDraft(FORM_DRAFT_IDS.nutritionMeal) !== null,
  );
  const [storageErr, setStorageErr] = useState("");
  const pendingThumbDeletesRef = useRef<
    Map<
      string,
      { timer: ReturnType<typeof setTimeout> | undefined; owner: string | null }
    >
  >(new Map());
  const didMountRef = useRef(false);

  useEffect(() => {
    const ok = persistNutritionLog(nutritionLog, NUTRITION_LOG_KEY);
    const err = ok
      ? ""
      : "Не вдалося зберегти журнал (переповнення сховища або приватний режим).";
    void Promise.resolve().then(() => setStorageErr(err));
  }, [nutritionLog]);

  // Тост залишається на хабі. Таймер фото має пережити вихід із модуля,
  // щоб «Повернути» ще могло скасувати видалення мініатюри.
  const detached = useRef(false);
  useLayoutEffect(() => {
    detached.current = false;
    return () => {
      detached.current = true;
    };
  }, []);

  // Журнал харчування живить і дайджест, і денну пораду коуча — але
  // інвалідуємо тут ЛИШЕ дайджест.
  //
  // Порада коуча навмисно НЕ інвалідується записом їжі. Вона денна за
  // контрактом (`useCoachInsight`: ключ за днем, `staleTime: Infinity`,
  // кеш у localStorage), і кожна інвалідація ламала цей контракт двічі.
  // По-перше видимо: людина записувала обід, поверталась на дашборд — і
  // читала ІНШИЙ текст. Не оновлений, а інший; денна порада не має
  // змінюватись під руками. По-друге в грошах: генерація коштує ~$0.004,
  // а снапшот, з якого вона будується, тижневий — одна страва зсуває
  // середні на кілька відсотків і майже ніколи не змінює висновок.
  //
  // Джерела правди для регенерації лишаються два, обидва усвідомлені:
  // pull-to-refresh (`HubMainContent`) і поява свіжих кореляцій після
  // тижневого дайджесту (`useWeeklyDigest`). Обидва — це «зʼявилось щось
  // нове», а не «користувач надрукував рядок».
  //
  // Audit 08 F11 звузив цей ефект із `coachKeys.all` / `digestKeys.all` до
  // одного ключа кожен; тут прибрано другу половину. `digestKeys.history`
  // лишається: це список, який людина може прокручувати просто зараз, і
  // він дешевий — жодної моделі, лише локальна вибірка.
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    queryClient.invalidateQueries({ queryKey: digestKeys.history });
  }, [nutritionLog, queryClient]);

  // Один рендер пов’язує додавання і скасування в тості після виходу.
  const additions = new Map<
    string,
    {
      owner: string | null;
      snapshot: ReturnType<typeof extractMealSnapshots>[number];
    }
  >();
  const pendingRemovals = new Set<string>();

  /**
   * Add a meal to the currently selected date and close the add-meal sheet.
   * Повертає день, під яким запис ЛЯГ: викликач бере його для «Скасувати»
   * (`handleRemoveMeal`) і ключа в тості, а не `selectedDate` зі свого
   * рендеру, який міг відстати від годинника.
   */
  const handleAddMeal = (meal: Partial<Meal>): string => {
    // День береться в момент збереження: вкладка могла перетнути північ,
    // а таймер `useDeviceDay` ще не встиг перерендерити хук.
    const targetDate = getActiveDate();
    // Екран перевертається разом із записом, а не лишається на вчора.
    refreshDeviceDay();
    setNutritionLog((log) => addLogEntry(log, targetDate, meal));
    setAddMealSheetOpen(false);
    // Момент рахується з поточного стану хука, а не всередині оновлювача:
    // оновлювач React кличе пізніше і може кликати двічі. `addLogEntry`
    // тут чистий, тож «після» для моменту збігається з тим, що ляже в лог.
    const next = addLogEntry(nutritionLog, targetDate, meal);
    if (next !== nutritionLog && meal.id) {
      const [snapshot] = extractMealSnapshots(
        addLogEntry({}, targetDate, meal),
      );
      if (snapshot)
        additions.set(snapshot.id, {
          owner: getNutritionDualWriteUserId(),
          snapshot,
        });
    }
    recordMealMoment(nutritionLog, next, targetDate);
    // Телеметрія (Хвиля 2, `nutrition_meal_logged`). Fire-and-forget поза
    // state-updater-ом: `setNutritionLog` — оновлювач, і сайд-ефект у ньому
    // виконався б у render-фазі (та сама пастка, що в routine).
    //
    // НАЗВИ СТРАВИ В PAYLOAD НЕМАЄ і не буде: `scrubPII` чистить за іменами
    // ключів (`packages/shared/src/lib/pii.ts`), тож `name` він не вирізав
    // би (Hard Rule #21). Їдуть лише enum-и і прапорці.
    //
    // `source` (як їжа потрапила в лог) і `macro_source` (звідки макроси) —
    // це РІЗНІ осі: фото без розпізнаних макросів дає `photo` + `manual`.
    // Схлопування їх в одне поле зробило б «скільки логів через AI»
    // неможливим питанням.
    trackEvent(ANALYTICS_EVENTS.NUTRITION_MEAL_LOGGED, {
      meal_type: typeof meal?.mealType === "string" ? meal.mealType : "unknown",
      source: meal?.source === "photo" ? "photo" : "manual",
      macro_source:
        typeof meal?.macroSource === "string" ? meal.macroSource : "manual",
      has_macros: Boolean(meal?.macros),
      ...readSignalContext("nutrition"),
    });
    return targetDate;
  };

  const handleEditMeal = (
    date: string,
    meal: Partial<Meal> & { id?: string },
  ) => {
    if (!meal?.id) return;
    setNutritionLog((log) => updateLogEntry(log, date, meal));
    setAddMealSheetOpen(false);
  };

  /**
   * Перенос запису на інший день. `toDate` приходить з поля дати (`YYYY-MM-DD`
   * без часової зони), тож ключ той самий, що й у нового запису (ADR-0078).
   */
  const handleMoveMeal = (
    fromDate: string,
    toDate: string,
    meal: Partial<Meal> & { id?: string },
  ) => {
    if (!meal?.id) return;
    const owner = getNutritionDualWriteUserId();
    const [moved] = extractMealSnapshots(addLogEntry({}, toDate, meal));
    setNutritionLog((log) => moveLogEntry(log, fromDate, toDate, meal));
    setAddMealSheetOpen(false);
    if (!owner || !moved) return;

    // Порівнюємо з тим, що записує адаптер: БЖВ лишаються дробовими,
    // але калорійність у nutrition_meals зберігається цілим числом.
    const expected = {
      ...moved,
      macros: moved.macros && {
        ...moved.macros,
        kcal: toIntOrNull(moved.macros.kcal),
      },
    };
    return () => {
      // Тост лишається на хабі. Чекаємо запису перенесення й звіряємо
      // актуальний рядок, щоб скасування не затерло новішу правку.
      void nutritionDualWriteIdle().then(() => {
        if (getNutritionDualWriteUserId() !== owner) return;
        const state = peekNutritionDualWriteState();
        if (!state) return;
        const current = state.meals.find(({ id }) => id === moved.id);
        if (
          !current ||
          diffNutritionDualWriteOps(
            { ...state, meals: [expected] },
            { ...state, meals: [current] },
          ).length > 0
        )
          return;
        triggerNutritionDualWrite(state, {
          ...state,
          meals: state.meals.map((row) =>
            row === current ? { ...row, dateKey: fromDate } : row,
          ),
        });
        if (detached.current)
          void queryClient.invalidateQueries({ queryKey: digestKeys.history });
      });
    };
  };

  /**
   * Копія записів в інший день і/або прийом. Повертає id клонів для «Скасувати».
   */
  const handleCopyMeals = (
    meals: readonly Meal[],
    toDate: string,
    mealType?: MealTypeId,
  ): string[] => {
    const clones = cloneMealsForCopy(meals, mealType);
    if (clones.length === 0) return [];
    // Тост зберігає пару обробників одного рендеру. Знімки потрібні лише
    // цьому замиканню, щоб не видалити пізнішу редакцію копії з хаба.
    const owner = getNutritionDualWriteUserId();
    for (const snapshot of extractMealSnapshots({
      [toDate]: { meals: clones },
    })) {
      additions.set(snapshot.id, { owner, snapshot });
    }
    setNutritionLog((log) =>
      clones.reduce((acc, c) => addLogEntry(acc, toDate, c), log),
    );
    setAddMealSheetOpen(false);
    return clones.map((c) => c.id);
  };

  /**
   * Remove a meal entry by date and ID and delete its photo thumbnail if any.
   */
  const handleRemoveMeal = (
    date: string,
    idOrMeal: string | (Partial<Meal> & { id?: string }),
    undoToastId?: number,
  ) => {
    const id =
      typeof idOrMeal === "string" ? idOrMeal : String(idOrMeal?.id || "");
    if (!id) return;
    const added = additions.get(id);
    if (added && added.owner !== getNutritionDualWriteUserId()) return;
    if (detached.current) {
      if (!added?.owner || added.snapshot.dateKey !== date) return;
      // Одне «Повернути» синхронно перелічує всі копії прийому. Видаляємо
      // їх одним записом, інакше другий знімок ще містить першу копію.
      const queued = pendingRemovals.size > 0;
      pendingRemovals.add(id);
      if (queued) return;
      void nutritionDualWriteIdle().then(() => {
        const ids = new Set(pendingRemovals);
        pendingRemovals.clear();
        if (added.owner !== getNutritionDualWriteUserId()) return;
        const state = peekNutritionDualWriteState();
        if (!state) return;
        const meals = state.meals.filter((current) => {
          if (!ids.has(current.id)) return true;
          const original = additions.get(current.id);
          if (!original || original.owner !== added.owner) return true;
          return (
            diffNutritionDualWriteOps(
              { ...state, meals: [original.snapshot] },
              { ...state, meals: [current] },
            ).length > 0
          );
        });
        if (meals.length === state.meals.length) return;
        triggerNutritionDualWrite(state, { ...state, meals });
        clearMealMoment(date);
        void queryClient.invalidateQueries({ queryKey: digestKeys.history });
      });
      return;
    }
    const pending = pendingThumbDeletesRef.current;
    clearTimeout(pending.get(id)?.timer);
    const deletion = {
      owner: getNutritionDualWriteUserId(),
      timer: undefined as ReturnType<typeof setTimeout> | undefined,
    };
    pending.set(id, deletion);
    const finish = () => {
      if (pending.get(id) !== deletion) return;
      pending.delete(id);
      void deleteMealThumbnail(id);
    };
    // Черга та пауза можуть тримати «Повернути» довше за звичайні 5 с.
    // Видалення без власного тоста (скасування додавання) лишаємо на таймері.
    if (undoToastId !== undefined) toast.afterGone(undoToastId, finish);
    else deletion.timer = setTimeout(finish, 6000);
    setNutritionLog((log) => removeLogEntry(log, date, id));
    clearMealMoment(date);
  };

  const handleRestoreMeal = (
    date: string,
    meal: Partial<Meal> & { id?: string },
  ) => {
    const id = String(meal?.id || "");
    if (!id) return;
    const pending = pendingThumbDeletesRef.current.get(id);
    if (pending && pending.owner !== getNutritionDualWriteUserId()) return;
    if (pending) {
      clearTimeout(pending.timer);
      pendingThumbDeletesRef.current.delete(id);
    }
    if (detached.current) {
      if (!pending?.owner) return;
      const state = peekNutritionDualWriteState();
      if (!state) return;
      // Видалення може ще стояти в черзі, а теплий кеш містити запис.
      // Явно пишемо лише повернений прийом, не зачіпаючи інші дні.
      const without = state.meals.filter((m) => m.id !== id);
      const restored = extractMealSnapshots(addLogEntry({}, date, meal));
      triggerNutritionDualWrite(
        { ...state, meals: without },
        { ...state, meals: [...without, ...restored] },
      );
      void queryClient.invalidateQueries({ queryKey: digestKeys.history });
      return;
    }
    setNutritionLog((log) => {
      // Idempotent undo — double-click на «Повернути» не повинен створювати
      // дублікат у логу. Реальна скарга: користувач тапав 2 рази, бо перший
      // тап здавалося «не спрацював», і отримував два ідентичні meal-и.
      const dayMeals = Array.isArray(log?.[date]?.meals) ? log[date].meals : [];
      if (dayMeals.some((m) => String(m?.id ?? "") === id)) return log;
      return addLogEntry(log, date, meal);
    });
  };

  /**
   * Copy all meals from the previous day into the currently selected date.
   */
  const duplicateYesterday = useCallback(() => {
    const date = getActiveDate();
    refreshDeviceDay();
    setNutritionLog((log) => duplicatePreviousDayMeals(log, date));
  }, [getActiveDate, refreshDeviceDay, setNutritionLog]);

  /**
   * Replace the entire log with data parsed from a JSON string.
   * Garbage-collects orphaned photo thumbnails.
   * Returns `false` on malformed JSON instead of throwing, so the UI
   * can show an import-failure toast without unmounting.
   * @param {string} text - JSON string of a full `NutritionLog`.
   * @returns {boolean}
   */
  const replaceLogFromJsonText = useCallback(
    (text: string) => {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        toast.error(
          "Це не резервна копія журналу. Вибери файл, збережений із Sergeant.",
        );
        return false;
      }
      setNutritionLog((_prev) => {
        const next = normalizeNutritionLog(parsed);
        const keep = collectMealIds(next);
        void gcMealThumbnails(keep, { maxDeletes: 2000 });
        return next;
      });
      return true;
    },
    [toast, setNutritionLog],
  );

  /**
   * Merge data from a JSON string into the existing log.
   * Existing meals are preserved; imported meals are appended.
   * Returns `false` on malformed JSON instead of throwing.
   * @param {string} text - JSON string of a `NutritionLog` to merge.
   * @returns {boolean}
   */
  const mergeLogFromJsonText = useCallback(
    (text: string) => {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        toast.error(
          "Це не резервна копія журналу. Вибери файл, збережений із Sergeant.",
        );
        return false;
      }
      setNutritionLog((log) => mergeNutritionLogs(log, parsed));
      return true;
    },
    [toast, setNutritionLog],
  );

  /**
   * Trim the log to the most recent `keepDays` calendar days.
   * Garbage-collects photo thumbnails for removed entries.
   * @param {number} keepDays - Number of most-recent days to keep.
   */
  const trimLogToLastDays = useCallback(
    (keepDays: number) => {
      setNutritionLog((prev) => {
        const next = trimLogOldestDays(prev, keepDays);
        const keep = collectMealIds(next);
        void gcMealThumbnails(keep, { maxDeletes: 2000 });
        return next;
      });
    },
    [setNutritionLog],
  );

  return {
    nutritionLog,
    setNutritionLog,
    selectedDate,
    getActiveDate,
    setSelectedDate,
    addMealSheetOpen,
    setAddMealSheetOpen,
    handleAddMeal,
    handleEditMeal,
    handleMoveMeal,
    handleCopyMeals,
    handleRemoveMeal,
    handleRestoreMeal,
    storageErr,
    duplicateYesterday,
    replaceLogFromJsonText,
    mergeLogFromJsonText,
    trimLogToLastDays,
  };
}
