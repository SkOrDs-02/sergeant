/**
 * Pure cross-module aggregation for the mobile Hub-Reports surface.
 *
 * Mirrors `apps/web/src/core/hub/hubReports.aggregation.ts`. The web copy
 * imports `@finyk/utils` (`calcFinykSpendingByDate`) and the web-only
 * `@shared/lib/ui/parseFizrukWorkouts`; neither resolves under the mobile
 * package graph, so this module aggregates the normalized report inputs.
 *
 * Day boundaries follow `Europe/Kyiv` semantics the same way the web copy
 * does — week is пн–нд, month is 1-ше … останнє число — computed off the
 * device's local `Date`, which matches the rest of the app's date helpers.
 */

import type { Workout } from "@sergeant/fizruk-domain/domain";
import { calcFinykSpendingByDate } from "@sergeant/finyk-domain/lib/spending";
import { toKyivISODate } from "@sergeant/shared";
import {
  calcRoutinePeriodCompletion,
  habitCountsTowardMetrics,
  type RoutinePeriodCompletionOptions,
  type RoutineState as RoutineSnapshot,
} from "@sergeant/routine-domain";
import {
  calcNutritionPeriodAverages,
  getDayMacros,
  type NutritionLogLike,
} from "@sergeant/nutrition-domain";

export type Period = "week" | "month";

export interface PeriodRange {
  start: Date;
  end: Date;
}

export function localDateKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

/**
 * Week: пн–нд (Kyiv-style; getDay() === 0 === неділя). Month: 1-ше –
 * останнє число. `offset = 0` — поточний період, `-1` — попередній.
 * `now` is injectable so callers/tests can pin "today".
 */
export function getPeriodRange(
  period: Period,
  offset = 0,
  now: Date = new Date(),
): PeriodRange {
  if (period === "week") {
    const mondayOffset = (now.getDay() + 6) % 7;
    const mon = new Date(now);
    mon.setDate(now.getDate() - mondayOffset + offset * 7);
    mon.setHours(0, 0, 0, 0);
    const sun = addDays(mon, 6);
    return { start: mon, end: sun };
  }
  const y = now.getFullYear();
  const m = now.getMonth() + offset;
  const start = new Date(y, m, 1);
  const end = new Date(y, m + 1, 0);
  return { start, end };
}

export function datesInRange(start: Date, end: Date): string[] {
  const dates: string[] = [];
  const d = new Date(start);
  while (d <= end) {
    dates.push(localDateKey(d));
    d.setDate(d.getDate() + 1);
  }
  return dates;
}

// ── Per-module aggregators ───────────────────────────────────────────────

export interface WorkoutsAggregate {
  count: number;
  daily: Record<string, number>;
}

export interface SpendingAggregate {
  total: number;
  daily: Record<string, number>;
}

export interface HabitsAggregate {
  pct: number;
  daily: Record<string, number>;
  dailyScheduled: Record<string, number>;
  scheduled: number;
}

export interface KcalAggregate {
  total: number;
  avg: number;
  daily: Record<string, number>;
}

export type ReportWorkout = Pick<Workout, "startedAt" | "endedAt">;

export function completedWorkoutStart(workout: ReportWorkout): Date | null {
  if (!workout.endedAt) return null;
  // The MMKV import stringified older epoch-millisecond timestamps.
  const ts = /^-?\d{10,}$/.test(workout.startedAt)
    ? Number(workout.startedAt)
    : Date.parse(workout.startedAt);
  const date = new Date(ts);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Counts finished workouts by their local start date inside the range. */
export function aggregateWorkouts(
  workouts: readonly ReportWorkout[],
  dates: string[],
): WorkoutsAggregate {
  const dateSet = new Set(dates);
  const daily: Record<string, number> = {};
  let count = 0;
  for (const w of workouts) {
    const startedDate = completedWorkoutStart(w);
    if (!startedDate) continue;
    const dk = localDateKey(startedDate);
    if (!dateSet.has(dk)) continue;
    count++;
    daily[dk] = (daily[dk] ?? 0) + 1;
  }
  return { count, daily };
}

export type SpendingInputs = Omit<
  Parameters<typeof calcFinykSpendingByDate>[1],
  "dateSet" | "localDateKeyFn"
> & { txList: Parameters<typeof calcFinykSpendingByDate>[0] };

/** Finance follows Kyiv day boundaries. The shared aggregator returns UAH. */
export function aggregateSpending(
  { txList, ...options }: SpendingInputs,
  dates: string[],
): SpendingAggregate {
  return calcFinykSpendingByDate(txList, {
    ...options,
    dateSet: new Set(dates),
    localDateKeyFn: toKyivISODate,
  });
}

export type RoutineState = Pick<
  RoutineSnapshot,
  "habits" | "completions" | "skips"
>;

/** Keeps the report's percentage and daily series on the Routine denominator. */
export function aggregateHabits(
  state: RoutineState | null,
  dates: string[],
  opts: Pick<RoutinePeriodCompletionOptions, "pausedFrom" | "todayKey"> = {},
): HabitsAggregate {
  if (
    !state?.habits.some(
      (habit) => !habit.archived && habitCountsTowardMetrics(habit),
    )
  ) {
    return { pct: 0, daily: {}, dailyScheduled: {}, scheduled: 0 };
  }
  const { pct, daily, dailyScheduled, scheduled } = calcRoutinePeriodCompletion(
    state.habits,
    state.completions,
    dates,
    { ...opts, skips: state.skips, weekInProgress: "by-attainability" },
  );
  return { pct, daily, dailyScheduled, scheduled };
}

/**
 * Daily kcal series and canonical period totals. The daily chart keeps
 * empty entries visible while the average counts days with logged calories.
 */
export function aggregateKcal(
  log: NutritionLogLike,
  dates: string[],
): KcalAggregate {
  const daily: Record<string, number> = {};
  for (const dk of dates) {
    if (!log?.[dk]) continue;
    daily[dk] = Math.round(getDayMacros(log, dk).kcal);
  }
  const { totalKcal, avgKcal } = calcNutritionPeriodAverages(log, dates);
  return { total: totalKcal, avg: avgKcal, daily };
}
