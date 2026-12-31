/**
 * useTabBadges — aggregates pending-item counts for the main tab bar badges.
 *
 * Each module can contribute a count:
 *   - routine: habits due today that are not yet checked off
 *   - finyk:   over-budget categories or unreviewed transactions
 *   - fizruk:  missed workouts this week
 *   - nutrition: unlogged meals today
 *
 * Returns `undefined` (no badge) when the count is 0 or unavailable, and
 * a numeric string (capped at "99+") when there are pending items.
 * Expo Router / React Navigation renders `tabBarBadge` as a red pill when
 * the value is a non-empty string or a positive number.
 *
 * Routine reads the current account's SQLite cache and subscribes to its
 * refresh signal. Other counters and the device day are checked periodically.
 */

import { useEffect, useState, useMemo } from "react";
import {
  deviceDayKey,
  deviceMondayStart,
  toKyivISODate,
} from "@sergeant/shared";
import { safeReadLS } from "@/lib/storage";
import { useRoutineSqliteReadTick } from "@/modules/routine/lib/sqliteReadGate";
import { getCachedOpenRoutineHabitCount } from "@/modules/routine/lib/sqliteReader";

// Storage keys for each module
const FINYK_BUDGETS_KEY = "finyk_budgets_v1";
const FINYK_TRANSACTIONS_KEY = "finyk_transactions_v1";
const FIZRUK_WORKOUTS_KEY = "fizruk_workouts_v1";
const FIZRUK_SCHEDULE_KEY = "fizruk_schedule_v1";
const NUTRITION_MEALS_KEY = "nutrition_meals_v1";

/**
 * День-ключ за годинником ПРИСТРОЮ (ADR-0078): звички, страви й тренування —
 * особисті сутності. До 2026-09-16 тут стояло `toISOString().slice(0, 10)`,
 * тобто UTC: для UTC+2/+3 із півночі до 02:00–03:00 бейджі показували
 * ВЧОРАШНІЙ день (аудит 2026-09-15 § 2) — патерн, який репо забороняє
 * коментарями ще в чотирьох місцях (`kyivClock.ts`). Експортовано лише для
 * тестів; `now` — для детермінованих кейсів.
 */
export function getTodayKey(now: Date = new Date()): string {
  return deviceDayKey(now);
}

/** Понеділок поточного тижня за пристроєм — та сама межа, що й для тренувань. */
export function getWeekStart(now: Date = new Date()): string {
  return deviceDayKey(deviceMondayStart(now));
}

/**
 * Фінансовий період — за Києвом (ADR-0078: бюджети й звіти, на відміну від
 * особистих сутностей, живуть у київській добі). Раніше й тут був UTC-зріз.
 */
export function getBudgetMonthKey(now: Date = new Date()): string {
  return toKyivISODate(now).slice(0, 7);
}

/**
 * Count budget categories that are over their limit this month.
 */
function countOverBudgetCategories(): number {
  try {
    const budgetsRaw = safeReadLS<unknown>(FINYK_BUDGETS_KEY, null);
    const transactionsRaw = safeReadLS<unknown>(FINYK_TRANSACTIONS_KEY, null);

    if (!Array.isArray(budgetsRaw) || !Array.isArray(transactionsRaw)) return 0;

    const thisMonth = getBudgetMonthKey(); // "YYYY-MM", київська доба

    // Calculate spending per category for this month
    const categorySpending: Record<string, number> = {};
    for (const tx of transactionsRaw) {
      if (!tx || typeof tx !== "object") continue;
      const transaction = tx as {
        date?: string;
        categoryId?: string;
        amount?: number;
      };
      if (!transaction.date?.startsWith(thisMonth)) continue;
      if (!transaction.categoryId) continue;
      categorySpending[transaction.categoryId] =
        (categorySpending[transaction.categoryId] || 0) +
        Math.abs(transaction.amount || 0);
    }

    // Count categories over budget
    return budgetsRaw.filter((b) => {
      if (!b || typeof b !== "object") return false;
      const budget = b as { id?: string; limit?: number };
      if (!budget.id || !budget.limit) return false;
      const spent = categorySpending[budget.id] || 0;
      return spent > budget.limit;
    }).length;
  } catch {
    return 0;
  }
}

/**
 * Count workouts missed this week based on schedule.
 */
function countMissedWorkouts(): number {
  try {
    const workoutsRaw = safeReadLS<unknown>(FIZRUK_WORKOUTS_KEY, null);
    const scheduleRaw = safeReadLS<unknown>(FIZRUK_SCHEDULE_KEY, null);

    if (!scheduleRaw || typeof scheduleRaw !== "object") return 0;
    const schedule = scheduleRaw as { daysPerWeek?: number };
    const targetDays = schedule.daysPerWeek || 3;

    const weekStart = getWeekStart();
    const today = getTodayKey();

    // Count completed workouts this week
    let completedThisWeek = 0;
    if (Array.isArray(workoutsRaw)) {
      for (const w of workoutsRaw) {
        if (!w || typeof w !== "object") continue;
        const workout = w as { date?: string; completed?: boolean };
        if (
          workout.date &&
          workout.date >= weekStart &&
          workout.date <= today &&
          workout.completed
        ) {
          completedThisWeek++;
        }
      }
    }

    // Calculate days passed in this week
    const weekStartDate = new Date(weekStart);
    const todayDate = new Date(today);
    const daysPassed =
      Math.floor(
        (todayDate.getTime() - weekStartDate.getTime()) / (1000 * 60 * 60 * 24),
      ) + 1;

    // Expected workouts by now (proportional to days passed)
    const expectedByNow = Math.floor((targetDays / 7) * daysPassed);
    const missed = Math.max(0, expectedByNow - completedThisWeek);

    return missed;
  } catch {
    return 0;
  }
}

/**
 * Count unlogged meals today (expected 3 meals: breakfast, lunch, dinner).
 */
function countUnloggedMeals(): number {
  try {
    const mealsRaw = safeReadLS<unknown>(NUTRITION_MEALS_KEY, null);
    const todayKey = getTodayKey();

    let loggedToday = 0;
    if (Array.isArray(mealsRaw)) {
      for (const m of mealsRaw) {
        if (!m || typeof m !== "object") continue;
        const meal = m as { date?: string };
        if (meal.date?.startsWith(todayKey)) {
          loggedToday++;
        }
      }
    }

    // Expect 3 main meals per day
    const expectedMeals = 3;
    return Math.max(0, expectedMeals - loggedToday);
  } catch {
    return 0;
  }
}

function formatBadge(count: number): string | undefined {
  if (count <= 0) return undefined;
  return count > 99 ? "99+" : String(count);
}

export interface TabBadges {
  /** Badge for the Routine tab — pending habits today. */
  routine: string | undefined;
  /** Badge for the Finyk tab — over-budget categories. */
  finyk: string | undefined;
  /** Badge for the Fizruk tab — missed workouts this week. */
  fizruk: string | undefined;
  /** Badge for the Nutrition tab — unlogged meals today. */
  nutrition: string | undefined;
}

export function useTabBadges(userId: string | null): TabBadges {
  useRoutineSqliteReadTick();
  const [today, setToday] = useState(getTodayKey);
  const routineCount = getCachedOpenRoutineHabitCount(userId, today);
  const [finykCount, setFinykCount] = useState(() =>
    countOverBudgetCategories(),
  );
  const [fizrukCount, setFizrukCount] = useState(() => countMissedWorkouts());
  const [nutritionCount, setNutritionCount] = useState(() =>
    countUnloggedMeals(),
  );

  useEffect(() => {
    const refresh = () => {
      setToday(getTodayKey());
      setFinykCount(countOverBudgetCategories());
      setFizrukCount(countMissedWorkouts());
      setNutritionCount(countUnloggedMeals());
    };

    // React Native doesn't have a universal storage-change event, but
    // a simple interval is cheap enough for this low-frequency update.
    const id = setInterval(refresh, 30_000); // every 30s
    return () => clearInterval(id);
  }, []);

  return useMemo(
    () => ({
      routine: formatBadge(routineCount),
      finyk: formatBadge(finykCount),
      fizruk: formatBadge(fizrukCount),
      nutrition: formatBadge(nutritionCount),
    }),
    [routineCount, finykCount, fizrukCount, nutritionCount],
  );
}
