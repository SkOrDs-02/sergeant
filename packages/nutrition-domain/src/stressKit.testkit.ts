/**
 * Спільний каркас стрес-тестів: сідований PRNG замість `fast-check` (його в
 * пакеті немає). Збій відтворюється за `seed` і номером прогону, а
 * повідомлення несе вхід, що зламав інваріант.
 */
export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NUM_RUNS = Number(process.env["STRESS_NUM_RUNS"] ?? 400);

export function forAll<T>(
  label: string,
  seed: number,
  gen: (r: Rng) => T,
  prop: (input: T) => void,
  runs = NUM_RUNS,
): void {
  const r = mulberry32(seed);
  for (let i = 0; i < runs; i += 1) {
    const input = gen(r);
    try {
      prop(input);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(
        `${label}: seed=${seed} run=${i} input=${JSON.stringify(input)}\n${msg}`,
      );
    }
  }
}

export const pick = <T>(r: Rng, xs: readonly T[]): T =>
  xs[Math.floor(r() * xs.length)]!;

/** Мітка дня `YYYY-MM-DD` без жодного локального `Date`. */
export function dayLabel(y: number, m: number, d: number): string {
  const t = new Date(Date.UTC(y, m, d));
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
