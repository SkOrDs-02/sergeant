/**
 * Last validated: 2026-06-15
 * Status: Active
 */
import { useCallback, useEffect, useState } from "react";
import type { Meal, MealTypeId } from "@sergeant/nutrition-domain";
import { todayISODate } from "@sergeant/nutrition-domain";
import { mealsByTypeForDay } from "./lib/nutritionStats";
import { useQuickAddMealFromChip } from "./hooks/useQuickAddMealFromChip";
import {
  useMealPantryOffer,
  type MealPantryLink,
} from "./hooks/useMealPantryOffer";
import { useRemoveMeal } from "./hooks/useRemoveMeal";
import type { MealSaveExtras } from "./components/meal-sheet/addMealSheetProps";
import type { DataStateQueryLike } from "@shared/components/ui/DataState";
import type { NutritionDayPlan } from "./hooks/useNutritionUiState";
import { NutritionHeader } from "./components/NutritionHeader";
import { NavActionLayout } from "@shared/components/ui/NavAction";
import { NutritionBottomNav } from "./components/NutritionBottomNav";
import { NutritionOverlays } from "./components/NutritionOverlays";
import { NutritionStartPage } from "./pages/NutritionStartPage";
import { NutritionPantryPage } from "./pages/NutritionPantryPage";
import { NutritionLogPage } from "./pages/NutritionLogPage";
import { NutritionMenuPage } from "./pages/NutritionMenuPage";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { Notice } from "@shared/components/ui/Notice";
import { NutritionAddAction } from "./components/NutritionAddAction";
import type { SourceTabId } from "./components/meal-sheet/SourceTabs";
import {
  MeshBackground,
  ModuleAccentProvider,
  SwipePages,
} from "@shared/components/layout";
import { PullToRefresh } from "@shared/components/ui/PullToRefresh";
import { requestCloudPull } from "@shared/lib/modules/cloudPullRequest";
import { useCloudPullPending } from "@shared/hooks/useCloudPullPending";
import { useQueryClient } from "@tanstack/react-query";
import { nutritionKeys } from "@shared/lib/api/queryKeys";
import { useNutritionPantries } from "./hooks/useNutritionPantries";
import { useNutritionLog } from "./hooks/useNutritionLog";
import { useNutritionDualWriteBoot } from "./hooks/useNutritionDualWriteBoot";
import { useNutritionSqliteReadBoot } from "./hooks/useNutritionSqliteReadBoot";
import { useNutritionSqliteReadTick } from "./lib/sqliteReadGate";
import { useShoppingList } from "./hooks/useShoppingList";
import { useNutritionUiState } from "./hooks/useNutritionUiState";
import { useNutritionRoute } from "./hooks/useNutritionRoute";
import { NUTRITION_PAGE_IDS } from "./lib/nutritionRouter";
import type {
  NutritionPage,
  PantrySubTab,
  MenuSubTab,
} from "./lib/nutritionRouter";
import { useNutritionReminders } from "./hooks/useNutritionReminders";
import { usePantryBarcodeScan } from "./hooks/usePantryBarcodeScan";
import { useNutritionRemoteActions } from "./hooks/useNutritionRemoteActions";
import { useNutritionPwaAction } from "./hooks/useNutritionPwaAction";
import { useNutritionRecipeCache } from "./hooks/useNutritionRecipeCache";
import { useNutritionPrefsState } from "./hooks/useNutritionPrefsState";
import { useNutritionQuickStatsWriter } from "./hooks/useNutritionQuickStatsWriter";
import { useRecipeCacheState } from "./hooks/useRecipeCacheState";
import { resolvePreferredEquipment } from "./lib/equipmentRequest";
import { fileToThumbnailBlob, saveMealThumbnail } from "./lib/mealPhotoStorage";
import { useToast } from "@shared/hooks/useToast";
import { usePullRefreshErrorToast } from "@shared/hooks/usePullRefreshErrorToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import type { AccessDenial } from "@shared/lib/api/accessDenial";
import { AccessDenialNotice } from "../../core/access/AccessDenialNotice";
import { DayPlanLoadingSkeleton } from "./components/DayPlanLoadingSkeleton";
import { usePantryAddedToast } from "./hooks/usePantryAddedToast";
import { useNutritionFirstRun } from "./hooks/useNutritionFirstRun";
import { useShoppingToPantry } from "./hooks/useShoppingToPantry";
import { pantryShortfallMessage } from "./lib/pantryShortfall";

interface NutritionAppProps {
  onGoToHub?: () => void;
  onOpenSettings?: () => void;
  pwaAction?: string | null;
  onPwaActionConsumed?: () => void;
}

// One-shot imperative follow-ups that must run *after* a page/state change has
// committed. Resolved by effects keyed on the relevant page/state, not timers.

export default function NutritionApp({
  onGoToHub,
  onOpenSettings,
  pwaAction,
  onPwaActionConsumed,
}: NutritionAppProps = {}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [statusText, setStatusText] = useState("");
  // A3, поставка 2: причина, з якої серверну дію не СТАРТУВАЛИ. Окремо
  // від `err` навмисно — той несе текст помилки, що вже сталась, а тут
  // запиту не було взагалі, і подача в людини інша: пояснення і дія.
  const [denial, setDenial] = useState<AccessDenial | null>(null);

  // Stage 4 PR #032 / #033: install the dual-write context and warm
  // the SQLite read cache once auth is known; both are no-ops when
  // the corresponding flags are off.
  useNutritionDualWriteBoot();
  useNutritionSqliteReadBoot();

  const {
    activePage,
    linkedDate,
    setActivePageAndHash: setActivePageAndHashRaw,
    pantrySubTab,
    menuSubTab,
    setPantrySubTab: setPantrySubTabRaw,
    setMenuSubTab: setMenuSubTabRaw,
  } = useNutritionRoute();
  const setActivePageAndHash = useCallback(
    (...args: Parameters<typeof setActivePageAndHashRaw>) => {
      setErr("");
      setActivePageAndHashRaw(...args);
    },
    [setActivePageAndHashRaw],
  );
  const setPantrySubTab = useCallback(
    (...args: Parameters<typeof setPantrySubTabRaw>) => {
      setErr("");
      setPantrySubTabRaw(...args);
    },
    [setPantrySubTabRaw],
  );
  const setMenuSubTab = useCallback(
    (...args: Parameters<typeof setMenuSubTabRaw>) => {
      setErr("");
      setMenuSubTabRaw(...args);
    },
    [setMenuSubTabRaw],
  );

  const {
    firstRunNutritionActive,
    markNutritionSeen,
    setFirstRunNutritionSurface,
  } = useNutritionFirstRun({
    activePage,
    menuSubTab,
  });

  // «Куди лягло» тост — див. `usePantryAddedToast` (рішення власника 2026-09-11).
  const { pantryRef, onPantryItemsAdded } = usePantryAddedToast(toast);

  const pantry = useNutritionPantries({
    setBusy,
    setErr,
    setStatusText,
    setDenial,
    onItemsAdded: onPantryItemsAdded,
    onConsumeShortfall: (s) => toast.info(pantryShortfallMessage(s)),
  });
  useEffect(() => {
    pantryRef.current = pantry;
  }, [pantry, pantryRef]);
  const log = useNutritionLog(activePage === "start" ? "today" : "selected");
  const { setSelectedDate } = log;
  useEffect(() => {
    if (linkedDate) setSelectedDate(linkedDate);
  }, [linkedDate, setSelectedDate]);
  const ui = useNutritionUiState();
  const shopping = useShoppingList();

  // AI-CONTEXT: Cross-page imperative follow-ups (open the add-meal sheet
  // once the Log page is mounted) are driven by this pending-action state
  // machine instead of `setTimeout` timing-guesses. An effect fires the
  // follow-up deterministically when the target page has committed, then
  // clears the action — no race on cold-load / low-end devices
  // (page-audit-08 F13). The photo-picker variant is gone: photo analysis
  // is an AddMealSheet step now, so «дати фото» ніде не чекає навігації.

  // Крок, з якого відкриється AddMealSheet: "photo" для шорткатів
  // `add_meal_photo`, інакше — звичайний "source".
  const [addMealInitialStep, setAddMealInitialStep] = useState<
    "source" | "photo"
  >("source");
  // Вкладка джерела, з якої відкриється крок «Джерело страви»: рядок
  // аркуша «Додати» в куті. Решта входів відкривають «Пошук».
  const [addMealInitialSourceTab, setAddMealInitialSourceTab] = useState<
    SourceTabId | undefined
  >(undefined);
  // Тип прийому, з яким відкриється аркуш. `null` — тип вгадує годинник
  // (`mealTypeByNow`), як і було для FAB. Не `null` рівно тоді, коли
  // людина тапнула конкретний сегмент hero: вона вже сказала, у який
  // прийом пише, і перепитувати це годинником — втрачати її намір.
  const [addMealInitialMealType, setAddMealInitialMealType] =
    useState<MealTypeId | null>(null);

  const sqliteCacheTick = useNutritionSqliteReadTick();
  const { prefs, setPrefs, prefsStorageErr } =
    useNutritionPrefsState(sqliteCacheTick);
  // Keep the Hub nutrition bento card's quick-stats snapshot in sync with
  // real meals/goal, not just the onboarding demo seed.
  useNutritionQuickStatsWriter({ log: log.nutritionLog, prefs });

  const {
    editingMeal,
    setEditingMeal,
    recipes,
    setRecipes,
    recipesTried,
    setRecipesTried,
    recipesRaw,
    setRecipesRaw,
    preferredEquipment,
    setPreferredEquipment,
    weekPlan,
    setWeekPlan,
    weekPlanRaw,
    setWeekPlanRaw,
    weekPlanBusy,
    setWeekPlanBusy,
    dayPlan,
    setDayPlan,
    dayPlanSavedAt,
    dayPlanBusy,
    setDayPlanBusy,
    shoppingBusy,
    setShoppingBusy,
    pantryScannerOpen,
    setPantryScannerOpen,
    pantryScanStatus,
    setPantryScanStatus,
  } = ui;

  // Комора одна на всі місця, тож і кеш рецептів один: скоуп ключа —
  // увесь запас, а не окрема полиця (активної комори більше немає).
  // Разовий вибір приладу, що вже зник зі списку, ні в запит, ні в ключ не йде.
  const effectivePreferred = resolvePreferredEquipment(
    prefs,
    preferredEquipment,
  );
  const {
    recipeCacheKey,
    equipmentKey,
    equipmentListKey,
    preferredKey,
    equipmentReady,
  } = useRecipeCacheState({
    pantryItems: pantry.effectiveItems,
    prefs,
    preferredEquipment: effectivePreferred,
  });

  const { equipmentChanged } = useNutritionRecipeCache({
    activePage,
    menuSubTab,
    recipeCacheKey,
    equipmentKey: equipmentListKey,
    preferredKey,
    equipmentReady,
    recipesTried,
    recipesCount: recipes.length,
    setRecipes,
    setRecipesRaw,
    setRecipesTried,
  });

  useNutritionReminders(prefs);

  // Відкритий аркуш прийому hero-стрічки: `null` — закритий. Тримаємо
  // тип, а не самі рядки, щоб аркуш перемальовувався за журналом —
  // видалення свайпом усередині нього має зникати з нього ж.
  const [openMealTypeSheet, setOpenMealTypeSheet] = useState<MealTypeId | null>(
    null,
  );

  // FAB (fab-and-manual-income spec §5): єдина точка входу для «додати
  // прийом їжі», уніфікована з рештою модулів. Скидає edit-стан, щоб
  // sheet завжди відкривався у create-режимі.
  const openAddMealAt = useCallback(
    (tab: SourceTabId | undefined) => {
      setEditingMeal(null);
      setAddMealInitialStep("source");
      setAddMealInitialSourceTab(tab);
      setAddMealInitialMealType(null);
      log.setAddMealSheetOpen(true);
    },
    [log, setEditingMeal],
  );

  // Форма додавання з уже обраним типом прийому. Той самий аркуш і той
  // самий крок «Джерело», що й у FAB, — різниця рівно в обраному типі.
  const handleOpenAddMealForType = useCallback(
    (type: MealTypeId) => {
      setEditingMeal(null);
      setAddMealInitialStep("source");
      setAddMealInitialSourceTab(undefined);
      setAddMealInitialMealType(type);
      log.setAddMealSheetOpen(true);
    },
    [log, setEditingMeal],
  );

  // Тап по сегменту hero-стрічки (рішення власника 2026-09-15).
  //
  // Сегмент несе факт («Вечеря, 520 ккал»), тож тап його РОЗГОРТАЄ:
  // відкривається `MealTypeSheet` із рядками цього прийому. Порожній
  // прийом розгортати нічим, тож для нього лишається попередня поведінка —
  // форма з обраним типом; інакше тап по порожньому сегменту вів би в
  // порожній аркуш, тобто в глухий кут. Аркуш власної кнопки «Додати» не
  // має навмисно — вхід «щось нове» в модулі один, FAB.
  const handlePickMealSegment = useCallback(
    (type: MealTypeId) => {
      const meals = mealsByTypeForDay(log.nutritionLog, todayISODate())[type];
      if (meals.length === 0) {
        handleOpenAddMealForType(type);
        return;
      }
      setOpenMealTypeSheet(type);
    },
    [log.nutritionLog, handleOpenAddMealForType],
  );

  // «Дати фото» ззовні модуля (PWA-шорткат `add_meal_photo`, hub
  // quick-action) — той самий sheet, відкритий одразу на кроці фото.
  // Раніше це був маршрут «закрити sheet → на Огляд → force-відкрити
  // disclosure → синтетичний клік по input» зі своєю state-машиною.
  // Всередині модуля вхід один — джерело «Фото» в самому sheet-і; CTA-картка
  // на «Огляді» прибрана 2026-08-17 як дубль (див. NutritionStartPage).
  const handleOpenMealPhoto = useCallback(() => {
    setEditingMeal(null);
    setAddMealInitialStep("photo");
    setAddMealInitialSourceTab(undefined);
    setAddMealInitialMealType(null);
    log.setAddMealSheetOpen(true);
  }, [log, setEditingMeal]);

  useNutritionPwaAction({
    pwaAction,
    setActivePageAndHash,
    onOpenAddMeal: openAddMealAt,
    onOpenMealPhoto: handleOpenMealPhoto,
    onPwaActionConsumed,
  });

  const {
    scan: handlePantryBarcodeDetected,
    notice: pantryBarcodeNotice,
    retry: retryPantryBarcodeLookup,
    dismissNotice: dismissPantryBarcodeNotice,
  } = usePantryBarcodeScan({
    pantry,
    setPantryScannerOpen,
    setPantryScanStatus,
  });

  const {
    recommendRecipes,
    fetchWeekPlan,
    fetchDayPlan,
    addMealFromPlan,
    generateShoppingList,
  } = useNutritionRemoteActions({
    setBusy,
    setErr,
    setStatusText,
    setDenial,
    pantry,
    prefs,
    preferredEquipment: effectivePreferred,
    recipes,
    setRecipes,
    setRecipesRaw,
    setRecipesTried,
    recipesTried,
    recipeCacheKey,
    equipmentKey,
    weekPlan,
    setWeekPlan,
    weekPlanRaw,
    setWeekPlanRaw,
    setWeekPlanBusy,
    setDayPlan,
    setDayPlanBusy,
    log,
    shopping: { setGeneratedList: shopping.previewGeneratedList },
    setShoppingBusy,
  });

  // «Покласти куплене в комору»: структурно, лише те, що лягло, з відкатом.
  const shoppingToPantry = useShoppingToPantry({ shopping, pantry, toast });

  // OD-27 Х-4 а: «Списати … із комори?» другим тостом після запису.
  const pantryOffer = useMealPantryOffer(toast, {
    items: pantry.pantryItems,
    consume: pantry.consumePantryItem,
    revert: pantry.revertConsume,
  });
  const removeMeal = useRemoveMeal({
    log,
    toast,
    pantry: {
      canRevert: pantry.canRevertConsume,
      revert: pantry.revertConsume,
    },
  });

  const wrappedSaveMeal = useCallback(
    async (
      meal: Meal,
      photoFile?: File | null,
      newDate?: string,
      extras?: MealSaveExtras,
    ) => {
      const isEdit = !!editingMeal?.id;
      if (isEdit && editingMeal && editingMeal.date) {
        const fromDate = editingMeal.date;
        if (newDate && newDate !== fromDate) {
          // Спершу правки в самому записі, потім переїзд на інший день.
          log.handleEditMeal(fromDate, meal);
          const undo = log.handleMoveMeal(fromDate, newDate, meal);
          const [y, m, d] = newDate.split("-");
          toast.success(
            `Страву перенесено на ${d}.${m}.${y}.`,
            undefined,
            undo && { label: "Скасувати", kind: "undo", onClick: undo },
          );
        } else {
          log.handleEditMeal(fromDate, meal);
          toast.success("Страву оновлено.");
        }
        setEditingMeal(null);
      } else {
        // День — той, під яким запис ЛЯГ (повертає `handleAddMeal`), а не
        // `log.selectedDate` цього рендеру: він міг відстати від годинника.
        const dateForLog = log.handleAddMeal(meal);
        const pending: { link?: MealPantryLink | undefined } = {};
        // Додавання миттєве і без підтвердження — тост мусить нести
        // «Скасувати», як quick-chip нижче (бета-фідбек 2026-08-07).
        const recordToastId = toast.success("Страву додано.", undefined, {
          label: "Скасувати",
          kind: "undo",
          onClick: () => {
            log.handleRemoveMeal(dateForLog, meal.id);
            pending.link?.undo();
          },
        });
        pending.link = pantryOffer(extras?.multiRow ? [] : [meal], {
          ticket: extras?.pantryTicket,
          after: recordToastId,
        });
      }
      // Оригінал фото приходить із AddMealSheet (крок фото демонтується
      // до збереження, тож file input там уже недоступний).
      if (meal.source === "photo" && photoFile) {
        const blob = await fileToThumbnailBlob(photoFile);
        if (blob) await saveMealThumbnail(meal.id, blob);
      }
    },
    [editingMeal, log, setEditingMeal, toast, pantryOffer],
  );

  // Phase 6.6 quick-chip: логіка в `useQuickAddMealFromChip` (винесено
  // 2026-08-07 під стелю Hard Rule #18).
  const handleQuickAddMealFromChip = useQuickAddMealFromChip({
    log,
    toast,
    pantryOffer,
  });

  const storageBanner = [
    log.storageErr,
    pantry.pantryStorageErr,
    prefsStorageErr,
  ]
    .filter(Boolean)
    .join(" ");

  // PTR refresh both invalidates nutrition RQ keys (so meal log / OFF
  // cache refetch on next read) and asks the App-level cloud-sync engine
  // for a pull. Both are awaited with `Promise.allSettled` so a slow
  // cloud-pull doesn't keep the spinner pinned past the refetch. A failed
  // cloud pull (`requestCloudPull` rejects with `ok: false`, e.g. offline)
  // is re-thrown so `PullToRefresh` calls `onError` instead of showing a
  // silent "success" (PR-H3 tail).
  const queryClient = useQueryClient();
  const handlePullRefresh = useCallback(async () => {
    const [, cloud] = await Promise.allSettled([
      queryClient.invalidateQueries({ queryKey: nutritionKeys.all }),
      requestCloudPull(2500),
    ]);
    if (cloud.status === "rejected") throw cloud.reason;
  }, [queryClient]);

  // PTR-fail: тост «Повторити» тим самим подвійним оновленням (спільний
  // хук усіх жестів, PR-X3 хвилі 8).
  const handlePullRefreshError = usePullRefreshErrorToast(handlePullRefresh);

  const cloudPullPending = useCloudPullPending();

  const dayPlanQuery: DataStateQueryLike<NutritionDayPlan | null> = {
    data: dayPlanBusy ? undefined : dayPlan,
    isLoading: dayPlanBusy,
  };

  return (
    // Sergeant v2 redesign (2026-05, PR-6) — Nutrition shell wraps content
    // in MeshBackground. ModuleAccentProvider drops asShellRoot; shell-root
    // role moves to MeshBackground (Hard Rule #12 — accent published
    // first, mesh DOM element inside).
    <ModuleAccentProvider module="nutrition" className="contents">
      {/* `bottom-nav-height-var` — див. FinykApp: навігацію малює модуль,
          тож і змінну висоти для `Sheet` виставляє він. */}
      <MeshBackground className="bottom-nav-height-var">
        <NavActionLayout>
          <NutritionHeader
            busy={busy}
            onGoToHub={onGoToHub}
            onOpenSettings={onOpenSettings}
          />

          <SwipePages
            ids={NUTRITION_PAGE_IDS}
            activeId={activePage}
            onChange={setActivePageAndHash}
          >
            <PullToRefresh
              onRefresh={handlePullRefresh}
              onError={handlePullRefreshError}
              variant="nutrition"
              enabled={!cloudPullPending}
            >
              <div className="max-w-2xl mx-auto px-4 pt-4 pb-6 w-full min-w-0 overflow-x-hidden">
                {/* Photo analyze/refine status renders inline inside the
                AddMealSheet photo step (`PhotoStep` owns its own busy/err
                state), so this banner only carries the flows without an
                in-place anchor: pantry list parsing, recipe/day-plan
                fetches, … */}
                {statusText && (
                  <Notice role="status" className="mb-4">
                    {statusText}
                  </Notice>
                )}
                {denial && (
                  <AccessDenialNotice
                    denial={denial}
                    onDismiss={() => setDenial(null)}
                    className="mb-4"
                  />
                )}
                {err && (
                  <Notice
                    tone="danger"
                    className="mb-4 flex items-start justify-between gap-3"
                    role="alert"
                  >
                    <span>{err}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      iconOnly
                      onClick={() => setErr("")}
                      aria-label="Закрити повідомлення про помилку"
                      className="shrink-0"
                    >
                      <Icon name="close" size="sm" aria-hidden />
                    </Button>
                  </Notice>
                )}
                {storageBanner && (
                  <Notice tone="ink" className="mb-4">
                    {storageBanner}
                  </Notice>
                )}

                {/* `grid-cols-[minmax(0,1fr)]`, а не дефолтна колонка `auto`:
                  `auto`-трек росте до min-content найширшої дитини, а
                  min-content рядка комори — це повний текст назви під
                  `truncate` (`white-space: nowrap`). `min-w-0` на самому
                  контейнері цього не знімає: він обмежує контейнер, а не
                  трек. Через це довгі назви з чеків Сільпо розпирали трек
                  ширше за екран, а `overflow-x-hidden` вище просто
                  обрізав недосяжний хвіст. */}
                <div className="grid grid-cols-[minmax(0,1fr)] gap-4 min-w-0 page-tabbar-pad">
                  {activePage === "start" && (
                    <NutritionStartPage
                      log={log}
                      prefs={prefs}
                      setActivePageAndHash={setActivePageAndHash}
                      onPickMeal={handlePickMealSegment}
                      // Нові чеки Сільпо пишуть у ТУ САМУ інстанцію `pantry`,
                      // що й вкладка «Комора» (спека silpo-pantry-confirm.md).
                      pantry={{
                        pantryItems: pantry.pantryItems,
                        upsertItem: pantry.upsertItem,
                        busy,
                      }}
                    />
                  )}

                  {activePage === "pantry" && (
                    <NutritionPantryPage
                      pantry={pantry}
                      shopping={shopping}
                      recipes={recipes}
                      weekPlan={weekPlan}
                      shoppingBusy={shoppingBusy}
                      busy={busy}
                      pantrySubTab={pantrySubTab}
                      setPantrySubTab={(id) =>
                        setPantrySubTab(id as PantrySubTab)
                      }
                      pantryScanStatus={pantryScanStatus}
                      setPantryScanStatus={setPantryScanStatus}
                      setPantryScannerOpen={setPantryScannerOpen}
                      pantryBarcodeNotice={pantryBarcodeNotice}
                      onRetryPantryBarcode={retryPantryBarcodeLookup}
                      onDismissPantryBarcodeNotice={dismissPantryBarcodeNotice}
                      toast={toast}
                      generateShoppingList={generateShoppingList}
                      shoppingToPantry={shoppingToPantry}
                    />
                  )}

                  {activePage === "log" && (
                    <NutritionLogPage
                      log={log}
                      toast={toast}
                      onAddMeal={handleOpenAddMealForType}
                      pantryOffer={pantryOffer}
                      onRemoveMeal={removeMeal}
                      setEditingMeal={setEditingMeal}
                    />
                  )}

                  {activePage === "menu" && (
                    <NutritionMenuPage
                      menuSubTab={menuSubTab}
                      setMenuSubTab={(id) => setMenuSubTab(id as MenuSubTab)}
                      pantry={pantry}
                      prefs={prefs}
                      setPrefs={setPrefs}
                      busy={busy}
                      err={err}
                      dayPlan={dayPlan}
                      dayPlanBusy={dayPlanBusy}
                      dayPlanQuery={dayPlanQuery}
                      dayPlanSavedAt={dayPlanSavedAt}
                      dayPlanLoadingSkeleton={<DayPlanLoadingSkeleton />}
                      fetchDayPlan={fetchDayPlan}
                      addMealFromPlan={(meal) => {
                        // Тост «Скасувати» живе тут, а не в дата-хуку — та сама
                        // межа, що для «куди лягло» вище. Хук повертає, КУДИ
                        // ліг запис, бо id він генерує сам (PR-N1).
                        const { id, dateKey } = addMealFromPlan(meal);
                        showUndoToast(toast, {
                          msg: "Страву додано.",
                          onUndo: () => log.handleRemoveMeal(dateKey, id),
                        });
                      }}
                      weekPlan={weekPlan}
                      weekPlanRaw={weekPlanRaw}
                      weekPlanBusy={weekPlanBusy}
                      fetchWeekPlan={fetchWeekPlan}
                      firstRunHint={firstRunNutritionActive}
                      onDismissFirstRunHint={() => {
                        markNutritionSeen();
                        setFirstRunNutritionSurface(false);
                      }}
                      recommendRecipes={recommendRecipes}
                      recipes={recipes}
                      recipesTried={recipesTried}
                      recipesRaw={recipesRaw}
                      preferredEquipment={effectivePreferred}
                      onPreferredEquipmentChange={setPreferredEquipment}
                      equipmentChanged={equipmentChanged}
                      wrappedSaveMeal={wrappedSaveMeal}
                      selectedDate={log.selectedDate}
                    />
                  )}
                </div>
              </div>
            </PullToRefresh>
          </SwipePages>

          <NutritionAddAction
            activePage={activePage}
            log={log}
            pantryItems={pantry.effectiveItems}
            toast={toast}
            onOpenAt={openAddMealAt}
            onOpenPhoto={handleOpenMealPhoto}
            onQuickAdd={handleQuickAddMealFromChip}
            pantryOffer={pantryOffer}
          />

          <NutritionBottomNav
            activePage={activePage}
            setActivePage={(id) => setActivePageAndHash(id as NutritionPage)}
          />

          <NutritionOverlays
            pantry={pantry}
            log={log}
            busy={busy}
            pantryScannerOpen={pantryScannerOpen}
            setPantryScannerOpen={setPantryScannerOpen}
            handlePantryBarcodeDetected={handlePantryBarcodeDetected}
            editingMeal={editingMeal}
            setEditingMeal={setEditingMeal}
            wrappedSaveMeal={wrappedSaveMeal}
            prefs={prefs}
            setPrefs={setPrefs}
            addMealInitialStep={addMealInitialStep}
            addMealInitialSourceTab={addMealInitialSourceTab}
            addMealInitialMealType={addMealInitialMealType}
            onQuickAddMeal={handleQuickAddMealFromChip}
            openMealTypeSheet={openMealTypeSheet}
            onOpenMealTypeSheet={setOpenMealTypeSheet}
            onCloseMealTypeSheet={() => setOpenMealTypeSheet(null)}
            toast={toast}
            pantryOffer={pantryOffer}
            onRemoveMeal={removeMeal}
            onAddToShopping={
              shopping.syncing
                ? undefined
                : (name) => shopping.addItem({ name })
            }
          />
        </NavActionLayout>
      </MeshBackground>
    </ModuleAccentProvider>
  );
}
