/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Чиста статистика для рядів `get_daily_series` і «Звʼязків».
 */
export function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 2) return NaN;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = (xs[i] as number) - mx;
    const b = (ys[i] as number) - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const den = Math.sqrt(dx * dy);
  return den === 0 ? NaN : num / den;
}

/** Average-rank transform (ties share the mean rank). */
export function rank(values: number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length).fill(0);
  let i = 0;
  while (i < order.length) {
    const cur = order[i];
    if (!cur) break;
    let j = i;
    while (j + 1 < order.length) {
      const next = order[j + 1];
      if (!next || next.v !== cur.v) break;
      j++;
    }
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) {
      const el = order[k];
      if (el) ranks[el.i] = avg;
    }
    i = j + 1;
  }
  return ranks;
}

export function spearman(xs: number[], ys: number[]): number {
  if (xs.length < 2) return NaN;
  return pearson(rank(xs), rank(ys));
}

/**
 * Рангова кореляція без спільного повільного тренду.
 *
 * Ранги: одна оренда на 14 000 ₴ інакше вирішує все. Тренд: дві величини, що
 * обидві поволі ростуть, збігаються щодня без жодного стосунку одна до
 * одної, тож із рангів знято порядковий номер дня (часткова кореляція).
 *
 * Береться слабша з двох оцінок, із трендом і без. Коли вони різних знаків,
 * результат 0: графік під карткою показував би протилежне до сказаного.
 */
export function trendFreeSpearman(
  xs: number[],
  ys: number[],
  dayIndex: number[],
): number {
  const r = spearman(xs, ys);
  const xt = spearman(xs, dayIndex);
  const yt = spearman(ys, dayIndex);
  const left = (1 - xt * xt) * (1 - yt * yt);
  // Величина, що йде рівно за календарем: крім тренду, в ній нічого немає.
  if (left < 1e-9) return 0;
  const partial = (r - xt * yt) / Math.sqrt(left);
  if (r * partial <= 0) return 0;
  return Math.sign(r) * Math.min(Math.abs(r), Math.abs(partial));
}

export function isConstant(values: readonly number[]): boolean {
  return values.every((v) => v === values[0]);
}

/** Менша група днів дає випадкове середнє й випадковий збіг. */
export const MIN_GROUP_DAYS = 3;

/**
 * Чи величина майже весь час однакова: від звичного значення відхиляються
 * менш ніж `MIN_GROUP_DAYS` дні. Одне тренування в день однієї покупки дає
 * `r = 1` на будь-якій кількості днів, а доказ там з однієї точки.
 */
export function isSparse(values: readonly number[]): boolean {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return values.length - Math.max(0, ...counts.values()) < MIN_GROUP_DAYS;
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 ? hi : ((sorted[mid - 1] ?? 0) + hi) / 2;
}
