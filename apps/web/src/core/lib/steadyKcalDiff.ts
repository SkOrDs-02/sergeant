/**
 * Last validated: 2026-12-26
 * Status: Active
 *
 * Різниця середніх калорій між двома групами днів чи тижнів, яка не залежить
 * від того, наскільки повно людина записує їжу.
 *
 * Повноту журналу Sergeant не знає (nutrition §5.2), тож висновок звучить,
 * лише коли його дають кілька вибірок днів і різниця не випадкова (рішення
 * власника 2026-12-26 «Уся рекомендація»). Показані числа завжди з першої
 * вибірки: це всі записані дні, які людина бачить у журналі.
 */

export interface KcalGroups {
  a: number[];
  b: number[];
}

/** Менша різниця нічого не каже про день. */
const MIN_DIFF = 50;
/** Різниця має бути щонайменше стількома стандартними похибками. */
const MIN_STANDARD_ERRORS = 2;
/** У скільки разів різниця може відрізнятись між вибірками. */
const MAX_RATIO = 2;

function mean(values: readonly number[]): number {
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function varianceOfMean(values: readonly number[]): number {
  const m = mean(values);
  const sum = values.reduce((s, v) => s + (v - m) ** 2, 0);
  return sum / (values.length - 1) / values.length;
}

function diffOf({ a, b }: KcalGroups): number {
  return mean(a) - mean(b);
}

function hasEnough({ a, b }: KcalGroups, perGroup: number): boolean {
  return a.length >= perGroup && b.length >= perGroup;
}

function isBeyondChance(groups: KcalGroups): boolean {
  const error = Math.sqrt(varianceOfMean(groups.a) + varianceOfMean(groups.b));
  return Math.abs(diffOf(groups)) >= MIN_STANDARD_ERRORS * error;
}

/**
 * `required` мусять мати досить днів і різницю понад випадкову. `optional`
 * (дні з трьома типами прийомів) має голос, лише коли днів вистачає: хто їсть
 * двічі на день, таких днів не має взагалі.
 */
export function steadyKcalDiff(
  required: readonly [KcalGroups, ...KcalGroups[]],
  optional: KcalGroups,
  { minPerGroup, minTotal = 0 }: { minPerGroup: number; minTotal?: number },
): { avgA: number; avgB: number; diff: number } | null {
  for (const groups of required) {
    if (!hasEnough(groups, minPerGroup)) return null;
    if (groups.a.length + groups.b.length < minTotal) return null;
    if (!isBeyondChance(groups)) return null;
  }
  const diffs = [
    ...required,
    ...(hasEnough(optional, minPerGroup) ? [optional] : []),
  ].map(diffOf);
  const sizes = diffs.map(Math.abs);
  const [first = 0] = diffs;
  if (diffs.some((d) => Math.sign(d) !== Math.sign(first))) return null;
  if (Math.min(...sizes) < MIN_DIFF) return null;
  if (Math.max(...sizes) > MAX_RATIO * Math.min(...sizes)) return null;

  const avgA = Math.round(mean(required[0].a));
  const avgB = Math.round(mean(required[0].b));
  return { avgA, avgB, diff: avgA - avgB };
}
