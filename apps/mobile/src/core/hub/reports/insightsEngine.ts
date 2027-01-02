/**
 * Cross-module insights for the mobile Hub-Reports surface.
 *
 * Workout and habit insights derived from the mobile SQLite caches.
 */

import { useMemo } from "react";
import {
  bestRoutineMonth,
  habitCountsTowardMetrics,
} from "@sergeant/routine-domain";
import { useFizrukSqliteReadTick } from "@/modules/fizruk/lib/sqliteReadGate";
import { getCachedFizrukSqliteState } from "@/modules/fizruk/lib/sqliteReader";
import { useRoutineSqliteReadTick } from "@/modules/routine/lib/sqliteReadGate";
import {
  getCachedSqliteCompletions,
  getCachedSqliteRoutineState,
} from "@/modules/routine/lib/sqliteReader";

import {
  completedWorkoutStart,
  getPeriodRange,
  localDateKey,
  type ReportWorkout,
  type RoutineState,
} from "./hubReports.aggregation";

export interface Insight {
  id: string;
  title: string;
  stat: string;
  detail: string;
}

const DOW_UK = [
  "Неділя",
  "Понеділок",
  "Вівторок",
  "Середа",
  "Четвер",
  "Пʼятниця",
  "Субота",
] as const;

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
] as const;

/** Insight: best day-of-week across at least 20 valid, finished workouts. */
function workoutDayInsight(workouts: readonly ReportWorkout[]): Insight | null {
  const dowCount = Array<number>(7).fill(0);
  let count = 0;
  for (const w of workouts) {
    const d = completedWorkoutStart(w);
    if (!d) continue;
    count++;
    const idx = d.getDay();
    dowCount[idx] = (dowCount[idx] ?? 0) + 1;
  }

  if (count < 20) return null;
  const maxCount = Math.max(...dowCount);
  const maxIdx = dowCount.indexOf(maxCount);

  return {
    id: "best_workout_day",
    title: "Найпродуктивніший день для тренувань",
    stat: DOW_UK[maxIdx] ?? "",
    detail: `${maxCount} з ${count} тренувань`,
  };
}

/**
 * Insight: best habit-completion month in history. Requires ≥ 28 total
 * completions AND ≥ 4 distinct ISO weeks with any completion.
 */
function bestHabitMonthInsight(
  { habits, completions, skips }: RoutineState,
  todayKey: string,
): Insight | null {
  const filteredCompletions = new Map<string, string[]>();
  const months = new Set<string>();
  const weekKeys = new Set<string>();
  let totalCompletions = 0;

  for (const h of habits) {
    if (h.archived || !habitCountsTowardMetrics(h)) continue;
    const done: string[] = [];
    for (const dk of completions[h.id] ?? []) {
      const date = new Date(`${dk}T00:00:00`);
      if (dk > todayKey || localDateKey(date) !== dk) continue;
      done.push(dk);
      months.add(dk.slice(0, 7));
      totalCompletions++;
      weekKeys.add(localDateKey(getPeriodRange("week", 0, date).start));
    }
    filteredCompletions.set(h.id, done);
  }

  if (totalCompletions < 28 || weekKeys.size < 4 || months.size < 2)
    return null;

  const best = bestRoutineMonth(
    habits,
    Object.fromEntries(filteredCompletions),
    {
      todayKey,
      skips,
    },
  );
  if (!best || best.pct < 10) return null;
  const year = best.monthKey.slice(0, 4);
  const month = Number(best.monthKey.slice(5));

  return {
    id: "best_habit_month",
    title: "Найпослідовніший місяць за звичками",
    stat: `${best.pct}%`,
    detail: `${MONTHS_UK[month - 1]} ${year}`,
  };
}

export function useReportInsights(): Insight[] {
  useFizrukSqliteReadTick();
  useRoutineSqliteReadTick();
  const { workouts } = getCachedFizrukSqliteState();
  const { habits, skips } = getCachedSqliteRoutineState();
  const { completions } = getCachedSqliteCompletions();
  const todayKey = localDateKey();
  return useMemo(
    () =>
      [
        workoutDayInsight(workouts),
        bestHabitMonthInsight({ habits, completions, skips }, todayKey),
      ].filter((insight): insight is Insight => insight !== null),
    [workouts, habits, completions, skips, todayKey],
  );
}
