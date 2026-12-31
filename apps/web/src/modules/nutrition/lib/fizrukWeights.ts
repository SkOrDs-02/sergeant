/**
 * Last validated: 2026-12-31
 * Status: Active
 *
 * Вага тіла з кешу Фізрука для розрахунків Їжі (ADR-0080: Фізрук володіє
 * тілом, Їжа читає).
 */
import { selectBodyWeightSamples } from "@sergeant/fizruk-domain";
import { deviceDayKey, type WeightPoint } from "@sergeant/nutrition-domain";
import { getCachedFizrukSqliteState } from "../../fizruk/lib/sqliteReader";

export function pointDay(at: string): string | null {
  const parsed = new Date(at);
  return Number.isNaN(parsed.getTime()) ? null : deviceDayKey(parsed);
}

export function collectWeights(start: string, end: string): WeightPoint[] {
  const cache = getCachedFizrukSqliteState();
  return selectBodyWeightSamples(cache.dailyLog, cache.measurements)
    .filter(({ dayKey }) => dayKey >= start && dayKey <= end)
    .map(({ dayKey, weightKg }) => ({ dateKey: dayKey, weightKg }));
}

/** Найсвіжіша вага з вікна незалежно від порядку точок. */
export function latestWeightKg(weights: readonly WeightPoint[]): number | null {
  let latest: WeightPoint | null = null;
  for (const point of weights) {
    if (!latest || point.dateKey > latest.dateKey) latest = point;
  }
  return latest?.weightKg ?? null;
}
