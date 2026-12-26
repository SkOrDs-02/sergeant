/**
 * Моменти запису їжі (ADR-0096).
 *
 * Запис у сховище доїжджає асинхронно, тож «після» рахується з нового логу:
 * інсайт калорій отримує лог параметром, а ряди звʼязків замінюють стовпці
 * їжі на суми з нового логу (`withNutritionLog`). Решта модулів у рядах
 * лишається такою, як у сховищі: запис їжі їх не змінює.
 */

import {
  comparableColumn,
  withNutritionLog,
  type DailyMetric,
  type DailySeries,
} from "../../lib/chatActions/crossActions/dailySeries";
import {
  KCAL_INSIGHT_MIN_DAYS,
  KCAL_INSIGHT_MIN_PER_GROUP,
  workoutKcalGroups,
  workoutKcalInsight,
  type Workout,
} from "../../lib/insightsEngine";
import type { NutritionLog } from "../../../modules/nutrition/lib/nutritionStorage";
import { isCrossModule, metricModule } from "../crossModuleLinkData";
import {
  CURATED_PAIRS,
  MIN_N,
  notablePairsFromSeries,
} from "../digestCorrelations";
import { approachRemaining, pickRarest, type Moment } from "./moments";

function isNutrition(metric: DailyMetric): boolean {
  return metricModule(metric) === "nutrition";
}

/**
 * Спільні дні пари: обидві метрики мають значення. Рахуємо тут, бо
 * `computePairwiseCorrelations` пари нижче порога не віддає зовсім, а
 * наближення цікавлять саме вони.
 */
function sharedDays(series: DailySeries, a: DailyMetric, b: DailyMetric) {
  const ca = comparableColumn(series, a) ?? [];
  const cb = comparableColumn(series, b) ?? [];
  let n = 0;
  for (let i = 0; i < ca.length; i++) {
    if (ca[i] !== undefined && cb[i] !== undefined) n++;
  }
  return n;
}

export interface MealMomentInput {
  prevLog: NutritionLog;
  nextLog: NutritionLog;
  workouts: Workout[];
  /** Ряди за вікно звʼязків (будь-якого стану їжі: стовпці їжі перераховуються). */
  series: DailySeries;
  target: string;
}

export function detectMealMoment({
  prevLog,
  nextLog,
  workouts,
  series,
  target,
}: MealMomentInput): Moment | null {
  const candidates: Moment[] = [];

  const kcalNow = workoutKcalInsight(workouts, nextLog);
  if (kcalNow && !workoutKcalInsight(workouts, prevLog)) {
    candidates.push({ kind: "threshold", target, detail: kcalNow.title });
  }

  const before = withNutritionLog(series, prevLog);
  const after = withNutritionLog(series, nextLog);
  const pairKey = (a: DailyMetric, b: DailyMetric) => `${a}|${b}`;
  const known = new Set(
    notablePairsFromSeries(before).map((p) => pairKey(p.a, p.b)),
  );
  const fresh = notablePairsFromSeries(after).find(
    (p) =>
      !known.has(pairKey(p.a, p.b)) &&
      isCrossModule(p.a, p.b) &&
      (isNutrition(p.a) || isNutrition(p.b)),
  );
  if (fresh) {
    candidates.push({ kind: "link", target, detail: fresh.phrase });
  }

  // Наближення до звʼязку: пара їжі з іншим модулем, якій бракує кількох
  // спільних днів. Про силу тут нічого не кажемо: до порога це не звʼязок
  // (ADR-0097), тож рядок обіцяє лише перевірку. Лише коли цей запис додав
  // спільний день: друга страва за день чи день без запису в іншому модулі
  // лічильник не зрушує, і рядку нема що сказати.
  const closest = CURATED_PAIRS.filter(
    (p) =>
      p.a in after.raw &&
      p.b in after.raw &&
      isCrossModule(p.a, p.b) &&
      (isNutrition(p.a) || isNutrition(p.b)),
  )
    .map((p) => ({ ...p, n: sharedDays(after, p.a, p.b) }))
    .filter(
      (p) =>
        approachRemaining(p.n, MIN_N) !== null &&
        p.n > sharedDays(before, p.a, p.b),
    )
    .sort((x, y) => y.n - x.n)[0];
  if (closest) {
    const other = isNutrition(closest.a) ? closest.b : closest.a;
    candidates.push({
      kind: "approach",
      target,
      value: approachRemaining(closest.n, MIN_N) ?? 0,
      detail: metricModule(other),
    });
  }

  // Наближення до висновку про калорії: лише коли в обох групах днів уже
  // досить, бракує тільки загальної кількості і цей запис додав новий день.
  if (!kcalNow) {
    const { kcalWorkout, kcalRest } = workoutKcalGroups(workouts, nextLog);
    const days = kcalWorkout.length + kcalRest.length;
    const prev = workoutKcalGroups(workouts, prevLog);
    const remaining = approachRemaining(days, KCAL_INSIGHT_MIN_DAYS);
    if (
      remaining !== null &&
      days > prev.kcalWorkout.length + prev.kcalRest.length &&
      kcalWorkout.length >= KCAL_INSIGHT_MIN_PER_GROUP &&
      kcalRest.length >= KCAL_INSIGHT_MIN_PER_GROUP
    ) {
      candidates.push({ kind: "approach", target, value: remaining });
    }
  }

  return pickRarest(candidates);
}
