/**
 * Pure-derived view layer for the Routine calendar.
 *
 * Given the canonical routine state, the time-state (mode + cursor +
 * selected day) and the active filters, derive everything the
 * calendar/stats UI needs to render: the active date range, the
 * filtered + grouped events, the day-count map, the localized labels
 * and the metrics (streak, completion, day progress).
 *
 * Split out of `useRoutineAppState.ts` as part of the Phase 2
 * decomposition (initiative 0001) so the orchestrator hook stays
 * under the 600-LOC lint guard. Everything here is `useMemo`-based
 * and contains no event listeners or side effects.
 */

import { useMemo } from "react";
import {
  buildHubCalendarEvents,
  dateKeyFromDate,
  FIZRUK_GROUP_LABEL,
  habitScheduledOnDate,
  parseDateKey,
} from "./lib/hubCalendarAggregate";
import { FINYK_SUB_GROUP_LABEL } from "./lib/finykSubscriptionCalendar";
import {
  isFlexibleHabit,
  weekDoneCountExcludingDate,
} from "@sergeant/routine-domain";
import { addDays, startOfIsoWeek } from "./lib/weekUtils";
import {
  calcRoutineDayProgress,
  completionRateForRange,
  flexibleMaxActiveStreak,
} from "./lib/streaks";
import {
  groupEventsForList,
  monthBounds,
  monthGrid,
  todayDate,
  type DateRange,
} from "./RoutineApp.helpers";
import type {
  RoutineCompletionRate,
  RoutineDayProgress,
} from "./context/RoutineCalendarContext";
import type { HubCalendarEvent, RoutineState } from "./lib/types";
import type { TimeState } from "./useRoutineTimeState";
import { useFizrukSqliteReadTick } from "@fizruk/lib/sqliteReadGate";
import { useFinykSqliteReadTick } from "@finyk/lib/sqliteReadGate";
import { formatUaWeekdayDate } from "@shared/lib/time/uaWeekdayDate";
import { formatMonthYear } from "@shared/lib/time/formatDate";

export interface UseRoutineDerivedDataParams {
  routine: RoutineState;
  timeState: TimeState;
  tagFilter: string | null;
  listQuery: string;
  finykCalendarTick: number;
}

export interface RoutineDerivedData {
  range: DateRange;
  events: HubCalendarEvent[];
  filtered: HubCalendarEvent[];
  listEvents: HubCalendarEvent[];
  grouped: Array<[string, HubCalendarEvent[]]>;
  tagChips: string[];
  /**
   * Зроблене й заплановане за кожен день видимого місяця до сьогодні
   * включно (смужки під датами). Поза режимом «Місяць» порожня мапа.
   */
  monthDayProgress: Map<string, RoutineDayProgress>;
  monthTitle: string;
  cells: Array<number | null>;
  rangeLabel: string;
  headlineDate: string;
  todayKey: string;
  /**
   * День, за який рахується `dayProgress` — обраний день для однодневних
   * режимів (today/tomorrow/day) і для місяця (там під календарем список
   * обраного дня), для тижня сьогодні. Той самий день має показувати денний звіт —
   * інакше кільце і аркуш під ним говорять про різні дні (PR-R6).
   */
  progressDayKey: string;
  streakMax: number;
  completionRateVal: RoutineCompletionRate;
  dayProgress: RoutineDayProgress;
  activeHabitsCount: number;
  hasNoHabits: boolean;
  hasListFilter: boolean;
  listIsEmpty: boolean;
  canBulkMark: boolean;
}

function fmtUk(key: string): string {
  return formatUaWeekdayDate(parseDateKey(key));
}

export function useRoutineDerivedData({
  routine,
  timeState,
  tagFilter,
  listQuery,
  finykCalendarTick,
}: UseRoutineDerivedDataParams): RoutineDerivedData {
  const { timeMode, monthCursor, selectedDay, todayKey } = timeState;

  const range = useMemo<DateRange>(() => {
    const t = todayDate();
    // `todayKey` зі стану: перерахунок на новій добі гарантований залежністю.
    const tk = todayKey;
    if (timeMode === "today") return { startKey: tk, endKey: tk };
    if (timeMode === "tomorrow") {
      const d = addDays(t, 1);
      const k = dateKeyFromDate(d);
      return { startKey: k, endKey: k };
    }
    if (timeMode === "day") {
      return { startKey: selectedDay, endKey: selectedDay };
    }
    if (timeMode === "week") {
      const anchor = parseDateKey(selectedDay);
      const s = startOfIsoWeek(anchor);
      const e = addDays(s, 6);
      return { startKey: dateKeyFromDate(s), endKey: dateKeyFromDate(e) };
    }
    return monthBounds(monthCursor.y, monthCursor.m);
  }, [timeMode, monthCursor.y, monthCursor.m, selectedDay, todayKey]);

  // План/шаблони Фізрука й підписки Фініка живуть у SQLite-кешах, які
  // прогріваються асинхронно: без цих тіків події не зʼявились би після
  // прогріву/мутації (кеш — модульна змінна, не React-стан).
  const fizrukSqliteTick = useFizrukSqliteReadTick();
  const finykSqliteTick = useFinykSqliteReadTick();

  const events = useMemo(() => {
    void finykCalendarTick; // Finyk mirror tick without mutating `routine`
    void fizrukSqliteTick;
    void finykSqliteTick;
    return buildHubCalendarEvents(routine, range, {
      showFizruk: routine.prefs.showFizrukInCalendar !== false,
      showFinykSubs: routine.prefs.showFinykSubscriptionsInCalendar !== false,
    });
  }, [routine, range, finykCalendarTick, fizrukSqliteTick, finykSqliteTick]);

  const filtered = useMemo(() => {
    let ev: HubCalendarEvent[] = events;
    if (tagFilter) {
      if (tagFilter === "__fizruk") ev = ev.filter((e) => e.fizruk);
      else if (tagFilter === "__finyk_sub") ev = ev.filter((e) => e.finykSub);
      else ev = ev.filter((e) => e.tagLabels.includes(tagFilter));
    }
    const q = listQuery.trim().toLowerCase();
    if (q) {
      ev = ev.filter((e) => {
        const hay =
          `${e.title} ${e.subtitle} ${(e.tagLabels || []).join(" ")} ${e.note || ""}`.toLowerCase();
        return hay.includes(q);
      });
    }
    return ev;
  }, [events, tagFilter, listQuery]);

  // AI-CONTEXT: атрактор №7 анти-слоп-стратегії §3.2 (chip-scroller без
  // стелі). Раніше сет безумовно вливав УСІ `routine.tags` незалежно від
  // видимого періоду — стеля відсутня, і чип для тега без подій у поточному
  // діапазоні все одно рендерився та вів у порожній стан. Тепер чип існує
  // лише для тегів, реально представлених подіями видимого періоду; хвіст
  // (теги поза чипами) покриває поле пошуку в `RoutineCalendarPanel`, яке
  // матчить `tagLabels` так само, як і чипи.
  const tagChips = useMemo<string[]>(() => {
    const set = new Set<string>();
    for (const e of events) {
      for (const x of e.tagLabels) {
        if (x !== FIZRUK_GROUP_LABEL && x !== FINYK_SUB_GROUP_LABEL) set.add(x);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b, "uk"));
  }, [events]);

  const listEvents = useMemo(() => {
    if (timeMode === "month")
      return filtered.filter((e) => e.date === selectedDay);
    return filtered;
  }, [filtered, timeMode, selectedDay]);

  const grouped = useMemo(() => groupEventsForList(listEvents), [listEvents]);

  const monthTitle = formatMonthYear(new Date(monthCursor.y, monthCursor.m, 1));

  const { cells } = monthGrid(monthCursor.y, monthCursor.m);

  const rangeLabel = useMemo(() => {
    if (timeMode === "today") return "Сьогодні";
    if (timeMode === "tomorrow") return "Завтра";
    if (timeMode === "day") {
      return formatUaWeekdayDate(parseDateKey(selectedDay));
    }
    if (timeMode === "week") return "Цей тиждень";
    return monthTitle;
  }, [timeMode, monthTitle, selectedDay]);

  const headlineDate = useMemo(() => {
    const t0 = todayDate();
    const tk = todayKey;
    if (timeMode === "day") return fmtUk(selectedDay);
    if (timeMode === "today") return fmtUk(tk);
    if (timeMode === "tomorrow") return fmtUk(dateKeyFromDate(addDays(t0, 1)));
    // AI-CONTEXT: місяць показує СВІЙ діапазон, як і тиждень. Раніше тут було
    // `fmtUk(selectedDay)`, а `applyMode("month")` ставить `selectedDay` на
    // сьогодні — тож герой у режимі місяця показував рівно сьогоднішню дату і
    // був не відрізнити від режиму «Сьогодні» (репорт власника 2026-08-17).
    // Межі місяця вже лежать у `range` (`monthBounds`), лишалось їх узяти.
    if (timeMode === "week" || timeMode === "month") {
      const a = fmtUk(range.startKey);
      const b = fmtUk(range.endKey);
      return range.startKey === range.endKey ? a : `${a} – ${b}`;
    }
    return fmtUk(tk);
  }, [timeMode, selectedDay, range.startKey, range.endKey, todayKey]);

  // AI-CONTEXT: гнучкий стрік (Хвиля 4, канон §4). Жорсткий `maxActiveStreak`
  // ламався на першому порожньому дні — включно з СЬОГОДНІШНІМ, тож щоранку
  // до першої відмітки герой показував «серія обірвалась». Гнучкий поважає
  // датовані паузи, пропуски з причиною й grace-бюджет. Число рухається
  // вгору — саме тому цей cutover іде разом із бампом METRICS_VERSION.
  const streakMax = useMemo(
    () =>
      flexibleMaxActiveStreak(
        routine.habits,
        routine.completions,
        todayKey,
        routine.skips ?? {},
      ),
    [routine.habits, routine.completions, routine.skips, todayKey],
  );

  // AI-CONTEXT: `pausedFrom: todayKey` — заморозка минулого (ADR-0079 §2).
  // `paused` — недатований булеан, тож без цього параметра пауза, поставлена
  // сьогодні, ретроактивно вимиває звичку з усього діапазону: людина ставить
  // паузу і бачить, як її минулий місяць переписується. Те саме трактування
  // вже діє в heatmap (`freezePausedPast`), тут воно доводить rate до тієї ж
  // семантики.
  const completionRateVal = useMemo(
    () =>
      completionRateForRange(
        routine.habits,
        routine.completions,
        range.startKey,
        // Майбутні дні тижня чи місяця ще не можна виконати, тож у
        // знаменнику їм не місце. Період, що цілком попереду, рахуємо весь:
        // обрізаний, він став би порожнім.
        range.startKey <= todayKey && range.endKey > todayKey
          ? todayKey
          : range.endKey,
        { pausedFrom: todayKey, skips: routine.skips ?? {} },
      ),
    [
      routine.habits,
      routine.completions,
      routine.skips,
      range.startKey,
      range.endKey,
      todayKey,
    ],
  );

  // Лічильник дня мусить рахувати ТОЙ день, який на екрані.
  //
  // AI-CONTEXT: раніше тут стояв жорсткий `todayKey..todayKey`, тож на
  // вкладці «Завтра» (і на будь-якому обраному дні) герой показував
  // сьогоднішні цифри поруч із завтрашнім заголовком і завтрашнім
  // списком — «0 з 3» під днем, у якому заплановано зовсім інше. Беремо
  // однодневний діапазон, коли він однодневний; у місяці це день, обраний у
  // календарі (його список стоїть під сіткою); для тижня лишається сьогодні.
  //
  // `pausedFrom: todayKey` не рухаємо: це заморозка минулого (ADR-0079
  // §2), вона привʼязана до «сьогодні», а не до показуваного дня.
  const progressDayKey =
    range.startKey === range.endKey
      ? range.startKey
      : timeMode === "month"
        ? selectedDay
        : todayKey;
  // Спільний селектор денного прогресу — `calcRoutineDayProgress`
  // (routine-domain), не інлайн-виклик: та сама функція, яку має
  // перейняти mobile-календар, щоб «N з M» не рахувалось двома різними
  // способами на двох платформах (unification audit 2026-08-31, finding
  // 1.19). `includeOnce` усередині: це лічильник чек-листа, не метрика —
  // список дня разову подію показує, тож і «N з M» мусить (канон §7 п.2).
  const dayProgress = useMemo(
    () =>
      calcRoutineDayProgress(
        routine.habits,
        routine.completions,
        progressDayKey,
        todayKey,
        routine.skips ?? {},
      ),
    [
      routine.habits,
      routine.completions,
      routine.skips,
      progressDayKey,
      todayKey,
    ],
  );

  // Той самий селектор, що й у лічильника дня: смужка під датою і «5 із 7»
  // над списком мусять сходитись.
  const monthDayProgress = useMemo(() => {
    const out = new Map<string, RoutineDayProgress>();
    if (timeMode !== "month") return out;
    const last = range.endKey < todayKey ? range.endKey : todayKey;
    for (
      let d = parseDateKey(range.startKey);
      dateKeyFromDate(d) <= last;
      d = addDays(d, 1)
    ) {
      const key = dateKeyFromDate(d);
      const day = calcRoutineDayProgress(
        routine.habits,
        routine.completions,
        key,
        todayKey,
        routine.skips ?? {},
      );
      if (day.scheduled > 0) out.set(key, day);
    }
    return out;
  }, [
    timeMode,
    range.startKey,
    range.endKey,
    routine.habits,
    routine.completions,
    routine.skips,
    todayKey,
  ]);

  const canBulkMark = useMemo(() => {
    if (range.startKey !== range.endKey) return false;
    const dk = range.startKey;
    // Майбутній день домен не позначає (PR-R3), тож без цього рядка кнопка
    // «Відмітити всі» лишалась би на зрізі «Завтра» і не робила б НІЧОГО —
    // рівно та мертва кнопка, яку цей же аудит ловив у Фініку (PR-F1).
    // `todayKey` тут — device-local (`anchoredTodayKey`), той самий ключ,
    // яким домен рахує межу.
    if (dk > todayKey) return false;
    for (const h of routine.habits) {
      if (h.archived) continue;
      const completionsForHabit = routine.completions[h.id] || [];
      if (completionsForHabit.includes(dk)) continue;
      // Гнучка звичка перестає бути запланованою, щойно тижневу ціль
      // добрано — без `weekDoneCount` предикат завжди істинний
      // (`schedule.ts`), тож кнопка «Відмітити всі» лишалась би активною
      // навіть коли добирати вже нічого (аудит 2026-09, PR-R4).
      const weekDoneCount = isFlexibleHabit(h)
        ? weekDoneCountExcludingDate(completionsForHabit, dk)
        : undefined;
      if (!habitScheduledOnDate(h, dk, { weekDoneCount })) continue;
      return true;
    }
    return false;
  }, [
    range.startKey,
    range.endKey,
    routine.habits,
    routine.completions,
    todayKey,
  ]);

  const activeHabitsCount = routine.habits.filter((h) => !h.archived).length;
  const hasNoHabits = activeHabitsCount === 0;
  const hasListFilter = Boolean(tagFilter) || listQuery.trim().length > 0;
  const listIsEmpty = grouped.length === 0;

  return {
    range,
    events,
    filtered,
    listEvents,
    grouped,
    tagChips,
    monthDayProgress,
    monthTitle,
    cells,
    rangeLabel,
    headlineDate,
    todayKey,
    progressDayKey,
    streakMax,
    completionRateVal,
    dayProgress,
    activeHabitsCount,
    hasNoHabits,
    hasListFilter,
    listIsEmpty,
    canBulkMark,
  };
}
