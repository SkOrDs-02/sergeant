/**
 * Моменти запису їжі (ADR-0096).
 *
 * Запис у сховище доїжджає асинхронно, тож «після» рахується з нового логу:
 * інсайт калорій отримує лог параметром, а ряди звʼязків замінюють стовпці
 * їжі на суми з нового логу (`withNutritionLog`). Решта модулів у рядах
 * лишається такою, як у сховищі: запис їжі їх не змінює.
 */

import { foodDaySamples } from "@sergeant/nutrition-domain/quick-stats";
import {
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
import { isCrossModule } from "../crossModuleLinkData";
import { metricModule } from "../metricModules";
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
 * Спільні дні пари, на яких стоять обидві обовʼязкові перевірки: без днів, де
 * записано мало калорій. Сьогодні рахується: до завтра день завершиться, а
 * прогрес людина бачить одразу після запису. Рахуємо тут, бо `computePairwiseCorrelations` пари
 * нижче порога не віддає зовсім, а наближення цікавлять саме вони.
 */
function sharedDays(
  series: DailySeries,
  log: NutritionLog,
  a: DailyMetric,
  b: DailyMetric,
) {
  const { withoutLow } = foodDaySamples(log, series.days);
  return series.days.filter(
    (day, i) =>
      series.raw[a]?.[i] !== undefined &&
      series.raw[b]?.[i] !== undefined &&
      withoutLow.has(day),
  ).length;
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
    .map((p) => ({ ...p, n: sharedDays(after, nextLog, p.a, p.b) }))
    .filter(
      (p) =>
        approachRemaining(p.n, MIN_N) !== null &&
        p.n > sharedDays(before, prevLog, p.a, p.b),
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
    const { withoutLow: now } = workoutKcalGroups(workouts, nextLog);
    const { withoutLow: prev } = workoutKcalGroups(workouts, prevLog);
    const days = now.a.length + now.b.length;
    const remaining = approachRemaining(days, KCAL_INSIGHT_MIN_DAYS);
    if (
      remaining !== null &&
      days > prev.a.length + prev.b.length &&
      now.a.length >= KCAL_INSIGHT_MIN_PER_GROUP &&
      now.b.length >= KCAL_INSIGHT_MIN_PER_GROUP
    ) {
      candidates.push({ kind: "approach", target, value: remaining });
    }
  }

  return pickRarest(candidates);
}
