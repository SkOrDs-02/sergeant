/**
 * Last validated: 2026-12-26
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
function rank(values: number[]): number[] {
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

export function isConstant(values: readonly number[]): boolean {
  return values.every((v) => v === values[0]);
}
