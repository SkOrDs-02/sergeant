/**
 * Last validated: 2026-12-31
 * Status: Active
 *
 * Вага тіла з кешу Фізрука для розрахунків Їжі (ADR-0080: Фізрук володіє
 * тілом, Їжа читає).
 */
import { deviceDayKey, type WeightPoint } from "@sergeant/nutrition-domain";
import { getCachedFizrukSqliteState } from "../../fizruk/lib/sqliteReader";

export function pointDay(at: string): string | null {
  const parsed = new Date(at);
  return Number.isNaN(parsed.getTime()) ? null : deviceDayKey(parsed);
}

export function collectWeights(start: string, end: string): WeightPoint[] {
  const cache = getCachedFizrukSqliteState();
  const byDay = new Map<string, number>();
  for (const entry of [...cache.measurements, ...cache.dailyLog]) {
    const value = entry.weightKg;
    const dateKey = pointDay(entry.at);
    if (
      dateKey &&
      dateKey >= start &&
      dateKey <= end &&
      typeof value === "number" &&
      Number.isFinite(value) &&
      value > 0 &&
      !byDay.has(dateKey)
    ) {
      byDay.set(dateKey, value);
    }
  }
  return [...byDay].map(([dateKey, weightKg]) => ({ dateKey, weightKg }));
}

/**
 * Найсвіжіша вага з вікна.
 *
 * Не `weights.at(-1)`: `collectWeights` наповнює `Map` у порядку кешу
 * fizruk (newest-first, спершу `measurements`, потім `dailyLog`), тож
 * останній елемент масиву — найСТАРІШИЙ день, ще й залежний від того,
 * який із двох джерельних масивів непорожній. Доменні функції
 * (`weightTrendEma`) сортують самі й цього не помічають, а ось
 * розрахунок цілі брав не ту вагу.
 */
export function latestWeightKg(weights: readonly WeightPoint[]): number | null {
  let latest: WeightPoint | null = null;
  for (const point of weights) {
    if (!latest || point.dateKey > latest.dateKey) latest = point;
  }
  return latest?.weightKg ?? null;
}
