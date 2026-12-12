/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Одиниця дистанції у Strong CSV (FULL-20261129-FIZRUK-15).
 *
 * Strong пише колонку `Distance` без одиниці: ні в заголовку, ні в рядках її
 * немає, вона живе в налаштуваннях застосунку (як і одиниця ваги, спека
 * `docs/work/specs/import-external-trackers.md`). Тож одиницю обирає людина,
 * а тут лише перерахунок у метри й підказка дефолту.
 */

export type StrongDistanceUnit = "km" | "mi" | "m";

const METERS_PER_UNIT: Readonly<Record<StrongDistanceUnit, number>> = {
  km: 1000,
  mi: 1609.344,
  m: 1,
};

/**
 * Значення з файлу → цілі метри (сховище тримає `distanceM` цілим). Дріб
 * вхідного значення не губиться: спершу множимо, потім округлюємо до метра.
 */
export function strongDistanceToMeters(
  value: number,
  unit: StrongDistanceUnit,
): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * METERS_PER_UNIT[unit]);
}

/**
 * Дефолт вибору одиниці з ненульових значень файлу. Медіана менша за 100 і
 * є дроби → кілометри (5,2 км, а не 5 м); інакше метри (цілі, як 40 м
 * переноски чи 1500 м бігу). Милі евристика не вгадує: їх від кілометрів за
 * числами не відрізнити, людина перемикає сама, бачачи прев'ю.
 */
export function guessStrongDistanceUnit(
  values: readonly number[],
): StrongDistanceUnit {
  const positive = values.filter((v) => Number.isFinite(v) && v > 0);
  if (positive.length === 0) return "m";
  const sorted = [...positive].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
      : (sorted[mid] ?? 0);
  const hasFraction = positive.some((v) => !Number.isInteger(v));
  return hasFraction && median < 100 ? "km" : "m";
}
