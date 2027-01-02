/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Метрики «напередодні»: вечір дня D-1 стоїть у рядку дня D, поруч зі сном
 * цієї ночі й самопочуттям ранку.
 */
import type { loadNutritionLog } from "../../../../modules/nutrition/lib/nutritionStorage";
import { dateKeyMinusDays } from "@sergeant/routine-domain";

/**
 * Раніше за 16:00 останній запис дня скоріше незаписана вечеря, ніж вечеря.
 * Такий день не виміряно.
 */
const EVENING_FROM = 16;

/** Година останнього записаного прийому їжі: 21:30 це 21.5. */
export function readLastMealHour(
  log: ReturnType<typeof loadNutritionLog>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [day, data] of Object.entries(log)) {
    let last = -1;
    for (const meal of data?.meals ?? []) {
      const m = /^(\d{1,2}):(\d{2})/.exec(meal?.time ?? "");
      if (m) last = Math.max(last, Number(m[1]) + Number(m[2]) / 60);
    }
    if (last >= EVENING_FROM && last < 24) out.set(day, last);
  }
  return out;
}

export function shiftToNextDay(
  readings: Map<string, number>,
): Map<string, number> {
  return new Map(
    [...readings].map(([day, value]) => [dateKeyMinusDays(day, -1), value]),
  );
}
