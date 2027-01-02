/**
 * Cross-module insights engine.
 * Reads routine / fizruk / nutrition from their canonical SQLite warm caches
 * and Finyk from its canonical spending context, and computes
 * correlations / patterns across weeks and months.
 *
 * Data sufficiency thresholds (per task spec):
 *   - Each insight requires ≥ 4 weeks of relevant activity OR ≥ 20 relevant events.
 *   - Specific per-insight gates are documented below.
 *
 * Last validated: 2026-05-19
 */

import { txTimeMs } from "@sergeant/finyk-domain/lib/transactions";
import { deviceDayKey, formatNumberUk, pluralUa } from "@sergeant/shared";
import { foodDaySamples } from "@sergeant/nutrition-domain/quick-stats";
import {
  bestRoutineMonth,
  calcRoutinePeriodCompletion,
} from "@sergeant/routine-domain";
import { readFinykStatsContext } from "../../modules/finyk/utils";
import { filterRefundCreditsByWindow } from "@sergeant/finyk-domain/lib/refundCredits";
import { netSpendWithRefunds } from "@sergeant/finyk-domain/lib/refundNetSpend";
import { maskAmountsInText } from "@finyk/lib/balanceVisibility";
import { loadRoutineState } from "../../modules/routine/lib/routineStorage";
import { getCachedFizrukSqliteState } from "@fizruk/lib/sqliteReader";
import { loadNutritionLog } from "@nutrition/lib/nutritionStorage";
import { getDayMacros } from "@sergeant/nutrition-domain";
import {
  getKyivDateParts,
  getKyivDayKey,
  getKyivWeekStart,
  getKyivWeekStartKey,
  parseKyivDate,
} from "@shared/lib/time/kyivTime";
import type { IconName } from "@shared/components/ui/Icon";
import { steadyKcalDiff, type KcalGroups } from "./steadyKcalDiff";

/* eslint-disable @typescript-eslint/no-non-null-assertion --
   pre-existing guarded index accesses (`dowCount[i]!`,
   `completions[h.id]!` after array / length guards). Day / week / month
   bucketing is Kyiv-anchored via the @shared/lib/time/kyivTime helpers
   (domain invariant: Europe/Kyiv day boundaries). */

export interface Insight {
  id: string;
  iconName: IconName;
  title: string;
  stat: string;
  detail: string;
}

export interface Workout {
  startedAt: string;
  endedAt?: string;
}

export function parseFizrukWorkouts(): Workout[] {
  // Canonical workouts — SQLite warm cache (`fizruk_workouts_v1` tombstoned).
  // Cold cache (`refreshedAt === null`) = no data. The insights only read
  // `startedAt` / `endedAt`, so map the domain `Workout` to the loose shape.
  const fizruk = getCachedFizrukSqliteState();
  if (fizruk.refreshedAt === null) return [];
  return fizruk.workouts.map((w) => ({
    startedAt: w.startedAt,
    ...(w.endedAt ? { endedAt: w.endedAt } : {}),
  }));
}

const DOW_UK = [
  "Неділя",
  "Понеділок",
  "Вівторок",
  "Середа",
  "Четвер",
  "Пʼятниця",
  "Субота",
];

const MONTHS_UK = [
  "Січень",
  "Лютий",
  "Березень",
  "Квітень",
  "Травень",
  "Червень",
  "Липень",
  "Серпень",
  "Вересень",
  "Жовтень",
  "Листопад",
  "Грудень",
];

/**
 * Пороги інсайтів. Експортовані, бо момент «поріг перетнуто» і рядок
 * наближення (ADR-0096) мусять читати ті самі числа, а не власні копії.
 */
export const WORKOUT_INSIGHT_MIN_WORKOUTS = 20;
export const HABIT_INSIGHT_MIN_COMPLETIONS = 28;
export const HABIT_INSIGHT_MIN_WEEKS = 4;
/** Найкращий місяць має з чим порівнюватись лише від двох місяців історії. */
export const HABIT_INSIGHT_MIN_MONTHS = 2;
/** Калорії в дні тренувань проти днів відпочинку (інсайт 4). */
export const KCAL_INSIGHT_MIN_DAYS = 20;
export const KCAL_INSIGHT_MIN_PER_GROUP = 7;
/** Тижнів у кожній групі інсайту «звички й калорії» (інсайт 5). */
const HABIT_WEEKS_MIN_PER_GROUP = 4;

/**
 * Insight 1: Best day-of-week for workouts.
 * Requires ≥ 20 completed workouts (satisfies both "4 weeks" and "20+ events").
 */
export function workoutDayInsight(
  all: Workout[] = parseFizrukWorkouts(),
): Insight | null {
  const workouts = all.filter((w) => w.endedAt);
  if (workouts.length < WORKOUT_INSIGHT_MIN_WORKOUTS) return null;

  const dowCount = Array<number>(7).fill(0);
  for (const w of workouts) {
    dowCount[getKyivDateParts(new Date(w.startedAt)).weekday]!++;
  }

  const maxCount = Math.max(...dowCount);
  if (maxCount < 3) return null;
  const maxIdx = dowCount.indexOf(maxCount);

  return {
    id: "best_workout_day",
    iconName: "calendar",
    title: "Найпродуктивніший день для тренувань",
    stat: DOW_UK[maxIdx]!,
    detail: `${maxCount} з ${workouts.length} ${pluralUa(workouts.length, WORKOUTS_GEN_FORMS)}`,
  };
}

/** Родовий після «з»: «з 21 тренування», «з 4 тренувань». */
const WORKOUTS_GEN_FORMS = {
  one: "тренування",
  few: "тренувань",
  many: "тренувань",
};

/** Від межі поточного тижня крокуємо за київськими понеділками, включно з переходами часу. */
function completedKyivWeeks() {
  let end = getKyivWeekStart(Date.now()).getTime();
  return Array.from({ length: 16 }, () => {
    const nextWeekStartMs = end;
    end = getKyivWeekStart(nextWeekStartMs - 1).getTime();
    return { weekStartMs: end, nextWeekStartMs };
  });
}

/** Скільки тижнів треба в КОЖНІЙ групі, щоб назвати різницю числом. */
const ACTIVE_WEEKS_MIN_GROUP = 4;

/**
 * Insight 2: Weekly spending in active weeks (≥3 workouts) vs rest weeks.
 * Requires ≥ 4 weeks with spending data AND ≥ 2 weeks in each group.
 * Excludes hidden transactions and internal transfers (mirrors report logic).
 */
function activeWeeksSpendingInsight(): Insight | null {
  const workouts = parseFizrukWorkouts().filter((w) => w.endedAt);
  const {
    txs,
    excludedTxIds,
    txSplits,
    txCategories,
    customCategories,
    refundCredits,
  } = readFinykStatsContext();

  if (workouts.length < 6) return null;

  const weekStats: Array<{ wCount: number; spending: number }> = [];
  for (const { weekStartMs, nextWeekStartMs } of completedKyivWeeks()) {
    const inWeek = (ms: number) => ms >= weekStartMs && ms < nextWeekStartMs;

    const wCount = workouts.filter((w) =>
      inWeek(new Date(w.startedAt).getTime()),
    ).length;

    // Тижневі витрати мінус повернення цього тижня по їхніх категоріях
    // (2026-11-29): те саме нетто, що в дайджесті й Звітах.
    const spending = netSpendWithRefunds({
      transactions: txs.filter((tx) => {
        if (excludedTxIds.has(String(tx.id))) return false;
        const ts = txTimeMs(tx.time);
        return inWeek(ts) && (tx.amount ?? 0) < 0;
      }),
      txSplits,
      txCategories,
      customCategories,
      refundCredits: filterRefundCreditsByWindow(
        refundCredits,
        weekStartMs,
        nextWeekStartMs,
      ),
    }).netTotal;

    if (spending > 0) weekStats.push({ wCount, spending });
  }

  if (weekStats.length < 4) return null;

  const activeWeeks = weekStats.filter((w) => w.wCount >= 3);
  const restWeeks = weekStats.filter((w) => w.wCount < 3);

  if (activeWeeks.length < 2 || restWeeks.length < 2) return null;

  const avgActive =
    activeWeeks.reduce((s, w) => s + w.spending, 0) / activeWeeks.length;
  const avgRest =
    restWeeks.reduce((s, w) => s + w.spending, 0) / restWeeks.length;

  // 6 тижнів проти 2 це не порівняння: відсоток на такій вибірці звучав як
  // висновок (рішення власника 2026-12-22). Кажемо, що є, без числа.
  if (Math.min(activeWeeks.length, restWeeks.length) < ACTIVE_WEEKS_MIN_GROUP) {
    return {
      id: "active_weeks_spending",
      iconName: "lightbulb",
      title: "Тренування й витрати",
      stat: "",
      detail: `Тижнів із 3+ тренуваннями: ${activeWeeks.length}, з меншою кількістю: ${restWeeks.length}. Замало, щоб робити висновок.`,
    };
  }

  if (avgRest === 0) return null;

  const diffPct = Math.round(((avgRest - avgActive) / avgRest) * 100);
  if (Math.abs(diffPct) < 5) return null;

  return {
    id: "active_weeks_spending",
    iconName: "lightbulb",
    title:
      diffPct > 0
        ? "Менші витрати в тижні з 3+ тренуваннями"
        : "Більші витрати в тижні з 3+ тренуваннями",
    stat: `${diffPct > 0 ? "−" : "+"}${Math.abs(diffPct)}%`,
    detail: `${formatNumberUk(Math.round(avgActive))} ₴ проти ${formatNumberUk(Math.round(avgRest))} ₴ витрат/тиж. За останні 16 завершених тижнів порівняно ${activeWeeks.length} з 3+ тренуваннями та ${restWeeks.length} з меншою кількістю.`,
  };
}

/** Накопичення до інсайту про найпослідовніший місяць. */
export interface HabitInsightProgress {
  completions: number;
  weeks: number;
  /** Завершені місяці з відмітками: лише вони змагаються за «найстабільніший». */
  finishedMonths: number;
}

type RoutineStateSlice = Pick<
  ReturnType<typeof loadRoutineState>,
  "habits" | "completions"
> &
  Partial<Pick<ReturnType<typeof loadRoutineState>, "skips">>;

export function habitInsightProgress(
  state: RoutineStateSlice,
  todayKey: string = deviceDayKey(),
): HabitInsightProgress {
  const habits = (state.habits || []).filter((h) => !h.archived);
  const completions = state.completions || {};
  const months = new Set<string>();
  const weekKeys = new Set<string>();
  let total = 0;

  for (const h of habits) {
    for (const dk of completions[h.id] || []) {
      if (dk.slice(0, 7) < todayKey.slice(0, 7)) months.add(dk.slice(0, 7));
      total++;
      const parsed = parseKyivDate(dk);
      if (parsed) weekKeys.add(getKyivWeekStartKey(parsed));
    }
  }
  return {
    completions: total,
    weeks: weekKeys.size,
    finishedMonths: months.size,
  };
}

/**
 * Insight 3: Best habit-completion month in history.
 * Requires ≥ 28 total completions (≈ 4 weeks × 1 habit/day minimum)
 * AND ≥ 4 distinct ISO weeks with any completion.
 *
 * Стан приймається параметром, щоб момент «поріг перетнуто» міг спитати
 * рушій про стан до і після запису, а не дублювати його умови.
 */
export function bestHabitMonthInsight(
  state: RoutineStateSlice = loadRoutineState(),
  todayKey: string = deviceDayKey(),
): Insight | null {
  const habits = (state.habits || []).filter((h) => !h.archived);
  if (habits.length === 0) return null;

  const {
    completions: totalCompletions,
    weeks,
    finishedMonths,
  } = habitInsightProgress(state, todayKey);

  if (
    totalCompletions < HABIT_INSIGHT_MIN_COMPLETIONS ||
    weeks < HABIT_INSIGHT_MIN_WEEKS
  )
    return null;

  if (finishedMonths < HABIT_INSIGHT_MIN_MONTHS) return null;

  // П-18 (А), 2026-11-18 (`METRICS_VERSION` 23): той самий знаменник, що
  // модуль: заплановані дні без днів «не зміг», поточний місяць до сьогодні
  // (`bestRoutineMonth`). Раніше тут стояло плоске «звички × дні місяця».
  const best = bestRoutineMonth(habits, state.completions || {}, {
    todayKey,
    skips: state.skips,
  });
  if (!best || best.pct < 10) return null;
  const bestMk = best.monthKey;
  const bestPct = best.pct;

  const [y, m] = bestMk.split("-").map(Number);
  const label = `${MONTHS_UK[m! - 1]} ${y}`;

  return {
    id: "best_habit_month",
    iconName: "flame",
    title: "Найстабільніший місяць за звичками",
    stat: `${bestPct}%`,
    detail: label,
  };
}

/**
 * Insight 4: Average kcal on workout days vs rest days.
 * Requires ≥ 20 total nutrition-logged days (satisfies "20+ events" spec threshold)
 * AND ≥ 7 days in each group (workout / rest).
 */
type NutritionLogShape = ReturnType<typeof loadNutritionLog>;

/**
 * Дні тренувань і дні відпочинку в трьох вибірках (`FoodDaySamples`): усі
 * записані, без днів, де записано мало, і лише з трьома типами прийомів.
 */
export function workoutKcalGroups(
  all: Workout[],
  log: NutritionLogShape,
): { logged: KcalGroups; withoutLow: KcalGroups; complete: KcalGroups } {
  const workoutDays = new Set<string>(
    all
      .filter((w) => w.endedAt)
      // Той самий ключ доби, що в журналу їжі: пристрою, не київський
      // (ADR-0078). Інакше пізнє тренування лягало на сусідній день.
      .map((w) => deviceDayKey(new Date(w.startedAt))),
  );
  const samples = foodDaySamples(log, Object.keys(log));
  const split = (days: ReadonlySet<string>): KcalGroups => {
    const groups: KcalGroups = { a: [], b: [] };
    for (const day of days) {
      groups[workoutDays.has(day) ? "a" : "b"].push(
        getDayMacros(log, day).kcal,
      );
    }
    return groups;
  };
  return {
    logged: split(samples.logged),
    withoutLow: split(samples.withoutLow),
    complete: split(samples.complete),
  };
}

/**
 * Дані приймаються параметрами з тієї ж причини, що й у
 * `bestHabitMonthInsight`: момент «поріг перетнуто» питає рушій про стан
 * до і після запису, а запис у сховище доїжджає асинхронно.
 */
export function workoutKcalInsight(
  all: Workout[] = parseFizrukWorkouts(),
  log: NutritionLogShape = loadNutritionLog(),
): Insight | null {
  const { logged, withoutLow, complete } = workoutKcalGroups(all, log);
  const found = steadyKcalDiff([logged, withoutLow], complete, {
    minPerGroup: KCAL_INSIGHT_MIN_PER_GROUP,
    minTotal: KCAL_INSIGHT_MIN_DAYS,
  });
  if (!found) return null;
  const { avgA: avgWorkout, avgB: avgRest, diff } = found;

  const sign = diff > 0 ? "+" : "";
  return {
    id: "workout_kcal",
    iconName: "leaf",
    title:
      diff > 0
        ? `У дні тренувань записано на ${formatNumberUk(diff)} ккал більше`
        : `У дні тренувань записано на ${formatNumberUk(Math.abs(diff))} ккал менше`,
    stat: `${sign}${formatNumberUk(diff)} ккал`,
    detail: `${formatNumberUk(avgWorkout)} проти ${formatNumberUk(avgRest)} ккал/день`,
  };
}

/**
 * Insight 5: Weekly habit completion % vs avg weekly kcal (cross-module correlation).
 * Compares high-habit weeks (≥ 70% completion) vs low-habit weeks (< 70%).
 * Requires ≥ 4 weeks with both habit and nutrition data in each group.
 */
function habitWeeksKcalInsight(): Insight | null {
  const state = loadRoutineState();
  const log = loadNutritionLog();
  const habits = (state.habits || []).filter((h) => !h.archived);
  const completions = state.completions || {};
  if (habits.length === 0) return null;

  const weeks: Array<{ habitPct: number; dates: string[] }> = [];

  for (const { weekStartMs } of completedKyivWeeks()) {
    const dates: string[] = [];
    for (let d = 0; d < 7; d++) {
      dates.push(getKyivDayKey(weekStartMs + (d * 24 + 12) * 3_600_000));
    }

    // Знаменник той самий, що в модулі: заплановане без паузи й «не зміг».
    const { completed: habitDone, scheduled } = calcRoutinePeriodCompletion(
      habits,
      completions,
      dates,
      { pausedFrom: deviceDayKey(), skips: state.skips },
    );
    const habitPct = scheduled > 0 ? habitDone / scheduled : 0;

    if (habitDone > 0) weeks.push({ habitPct, dates });
  }

  const samples = foodDaySamples(
    log,
    weeks.flatMap((w) => w.dates),
  );
  const split = (days: ReadonlySet<string>): KcalGroups => {
    const groups: KcalGroups = { a: [], b: [] };
    for (const { habitPct, dates } of weeks) {
      const kcal = dates
        .filter((dk) => days.has(dk))
        .map((dk) => getDayMacros(log, dk).kcal);
      if (kcal.length === 0) continue;
      groups[habitPct >= 0.7 ? "a" : "b"].push(
        kcal.reduce((s, k) => s + k, 0) / kcal.length,
      );
    }
    return groups;
  };
  const logged = split(samples.logged);
  const found = steadyKcalDiff(
    [logged, split(samples.withoutLow)],
    split(samples.complete),
    { minPerGroup: HABIT_WEEKS_MIN_PER_GROUP },
  );
  if (!found) return null;
  const { avgA: avgKcalHigh, avgB: avgKcalLow, diff } = found;

  const sign = diff > 0 ? "+" : "";
  return {
    id: "habit_weeks_kcal",
    iconName: "activity",
    title:
      diff > 0
        ? `У тижні з 70%+ звичок записано на ${formatNumberUk(Math.abs(diff))} ккал більше`
        : `У тижні з 70%+ звичок записано на ${formatNumberUk(Math.abs(diff))} ккал менше`,
    stat: `${sign}${formatNumberUk(diff)} ккал`,
    detail: `${formatNumberUk(avgKcalHigh)} проти ${formatNumberUk(avgKcalLow)} ккал/день. За останні 16 завершених тижнів порівняно ${logged.a.length} із виконанням від 70% та ${logged.b.length} нижче 70%.`,
  };
}

/**
 * Returns up to 4 cross-module insights computed from canonical module data.
 * Returns an empty array when there is not enough data in all insights.
 */
export function generateInsights(): Insight[] {
  return [
    workoutDayInsight(),
    activeWeeksSpendingInsight(),
    bestHabitMonthInsight(),
    workoutKcalInsight(),
    habitWeeksKcalInsight(),
  ]
    .filter((x): x is Insight => Boolean(x))
    .slice(0, 4)
    .map((i) => ({ ...i, detail: maskAmountsInText(i.detail) }));
}
