/**
 * useTabBadges — aggregates pending-item counts for the main tab bar badges.
 *
 * Each module can contribute a count:
 *   - routine: habits due today that are not yet checked off
 *   - finyk:   exceeded spending limits
 *   - fizruk:  missed workouts this week
 *   - nutrition: unlogged meals today
 *
 * Returns `undefined` (no badge) when the count is 0 or unavailable, and
 * a numeric string (capped at "99+") when there are pending items.
 * Expo Router / React Navigation renders `tabBarBadge` as a red pill when
 * the value is a non-empty string or a positive number.
 *
 * Each badge reads its SQLite cache and reacts to refreshes.
 * A timer keeps the device day current while the tab layout stays mounted.
 */

import { useEffect, useState, useMemo } from "react";
import {
  deviceDayKey,
  deviceMondayStart,
  toKyivISODate,
} from "@sergeant/shared";
import {
  normalizeMonthlyPlanState,
  parseDateKey,
} from "@sergeant/fizruk-domain/domain/plan/index";
import { workoutDateKey } from "@sergeant/fizruk-domain/domain/workouts/journal";
import { assetTransferTxIds } from "@sergeant/finyk-domain/domain/assets";
import { calcLimitUsages } from "@sergeant/finyk-domain/domain/budget";
import { buildFinykSpendingUniverse } from "@sergeant/finyk-domain/lib/metrics";
import { collectRefundCredits } from "@sergeant/finyk-domain/lib/refundCredits";
import { MEAL_ORDER } from "@sergeant/nutrition-domain";
import { selectHabitsForNow } from "@sergeant/routine-domain";
import { useFinykMonoMirrorTick } from "@/modules/finyk/lib/monoMirrorGate";
import { getCachedFinykMonoMirrorState } from "@/modules/finyk/lib/monoMirrorReader";
import { useFinykSqliteReadTick } from "@/modules/finyk/lib/sqliteReadGate";
import { getCachedFinykSqliteState } from "@/modules/finyk/lib/sqliteReader";
import { useFizrukSqliteReadTick } from "@/modules/fizruk/lib/sqliteReadGate";
import { getCachedFizrukSqliteState } from "@/modules/fizruk/lib/sqliteReader";
import { useNutritionSqliteReadTick } from "@/modules/nutrition/lib/sqliteReadGate";
import { getCachedNutritionSqliteState } from "@/modules/nutrition/lib/sqliteReader";
import { useRoutineSqliteReadTick } from "@/modules/routine/lib/sqliteReadGate";
import {
  getCachedSqliteCompletions,
  getCachedSqliteRoutineState,
} from "@/modules/routine/lib/sqliteReader";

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

function formatBadge(count: number): string | undefined {
  if (count <= 0) return undefined;
  return count > 99 ? "99+" : String(count);
}

export interface TabBadges {
  /** Badge for the Routine tab — pending habits today. */
  routine: string | undefined;
  /** Badge for the Finyk tab — exceeded spending limits. */
  finyk: string | undefined;
  /** Badge for the Fizruk tab — missed workouts this week. */
  fizruk: string | undefined;
  /** Badge for the Nutrition tab — unlogged meals today. */
  nutrition: string | undefined;
}

export function useTabBadges(): TabBadges {
  const [now, setNow] = useState(() => new Date());
  const todayKey = getTodayKey(now);
  const weekStart = getWeekStart(now);

  useFinykSqliteReadTick();
  useFinykMonoMirrorTick();
  useFizrukSqliteReadTick();
  useRoutineSqliteReadTick();
  useNutritionSqliteReadTick();
  const finyk = getCachedFinykSqliteState();
  const mono = getCachedFinykMonoMirrorState();
  const fizruk = getCachedFizrukSqliteState();
  const routine = getCachedSqliteRoutineState();
  const completions = getCachedSqliteCompletions();
  const nutrition = getCachedNutritionSqliteState();

  const finykCount = useMemo(() => {
    if (finyk.refreshedAt === null || finyk.budgets.length === 0) return 0;
    const { transactions, excludedTxIds } = buildFinykSpendingUniverse({
      bankTxs: mono.transactions,
      manualExpenses: finyk.manualExpenses,
      hiddenTxIds: finyk.hiddenTransactions,
      excludedStatTxIds: finyk.excludedStatTxIds,
      txCategories: finyk.txCategories,
      receivables: finyk.receivables,
      assetTransferTxIds: assetTransferTxIds(finyk.manualAssets),
    });
    const refundCredits = collectRefundCredits({
      transactions,
      txCategories: finyk.txCategories,
      excludedStatTxIds: finyk.excludedStatTxIds,
      hiddenTxIds: finyk.hiddenTransactions,
    });
    return calcLimitUsages(
      finyk.budgets,
      transactions.filter((tx) => !excludedTxIds.has(tx.id)),
      {
        now,
        txCategories: finyk.txCategories,
        txSplits: finyk.txSplits,
        customCategories: finyk.customCategories,
        refundCredits,
      },
    ).filter((usage) => usage.overLimit).length;
  }, [finyk, mono, now]);

  const fizrukCount = useMemo(() => {
    const days = normalizeMonthlyPlanState(fizruk.monthlyPlan).days;
    const missedDays = new Set<string>();
    const date = parseDateKey(weekStart);
    for (let day = weekStart; day < todayKey; day = getTodayKey(date)) {
      if (days[day]) missedDays.add(day);
      date.setDate(date.getDate() + 1);
    }
    if (missedDays.size === 0) return 0;
    for (const workout of fizruk.workouts) {
      if (!workout.endedAt) continue;
      const day = workoutDateKey(workout);
      if (day) missedDays.delete(day);
      if (missedDays.size === 0) break;
    }
    return missedDays.size;
  }, [fizruk, todayKey, weekStart]);

  const routineCount = useMemo(() => {
    if (routine.refreshedAt === null || completions.refreshedAt === null) {
      return 0;
    }
    return selectHabitsForNow(
      {
        habits: routine.habits,
        habitOrder: routine.habitOrder,
        completions: completions.completions,
      },
      todayKey,
      0,
    ).totalOpen;
  }, [routine, completions, todayKey]);

  const nutritionCount = useMemo(() => {
    if (nutrition.refreshedAt === null) return 0;
    const logged = new Set(
      nutrition.log[todayKey]?.meals.map((m) => m.mealType),
    );
    return MEAL_ORDER.filter((type) => type !== "snack" && !logged.has(type))
      .length;
  }, [nutrition, todayKey]);

  useEffect(() => {
    const id = setInterval(() => {
      const current = new Date();
      setNow((previous) =>
        getTodayKey(previous) !== getTodayKey(current) ||
        toKyivISODate(previous) !== toKyivISODate(current)
          ? current
          : previous,
      );
    }, 30_000);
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
