import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { calcFizrukPeriodAggregate } from "./periodAggregate.js";

const RUNS = { numRuns: 60 };
const NOW = Date.UTC(2026, 10, 25, 12);
const DAY_MS = 86_400_000;

const wildNum = fc.oneof(
  fc.double({ min: -1e12, max: 1e12 }),
  fc.integer({ min: -1000, max: 1000 }),
  fc.constantFrom(Number.NaN, Infinity, -Infinity, 0, -0, 1e12, -1e12),
  // SQLite і сервер віддають числа й рядками: «80», «», « ».
  fc.constantFrom(
    "80",
    "",
    " ",
    "-3",
    "abc",
  ) as unknown as fc.Arbitrary<number>,
);

const workoutArb = fc.record(
  {
    startedAt: fc.oneof(
      fc
        .integer({ min: NOW - 30 * DAY_MS, max: NOW + DAY_MS })
        .map((ms) => new Date(ms).toISOString()),
      fc.constantFrom("", "garbage"),
    ),
    endedAt: fc.option(fc.constant(new Date(NOW).toISOString())),
    items: fc.array(
      fc.record(
        {
          nameUk: fc.option(
            fc.constantFrom("Жим", "Присід", "constructor", "__proto__"),
          ),
          type: fc.constantFrom("strength", "time", undefined),
          measure: fc.constantFrom("weight_reps", "reps", undefined),
          sets: fc.array(
            fc.record(
              { weightKg: wildNum, reps: wildNum },
              { requiredKeys: [] },
            ),
            { maxLength: 5 },
          ),
        },
        { requiredKeys: [] },
      ),
      { maxLength: 4 },
    ),
  },
  { requiredKeys: [] },
);

const finiteNonNeg = (n: number) => Number.isFinite(n) && n >= 0;

describe("періодний агрегатор на довільних тренуваннях", () => {
  it("лічильник у межах, обʼєм скінченний і невідʼємний, вхід не мутується", () => {
    fc.assert(
      fc.property(
        fc.array(workoutArb, { maxLength: 20 }),
        fc.boolean(),
        (workouts, strengthOnly) => {
          const before = structuredClone(workouts);
          const agg = calcFizrukPeriodAggregate(workouts, {
            start: NOW - 14 * DAY_MS,
            end: NOW,
            strengthOnly,
          });
          expect(agg.workoutsCount).toBeLessThanOrEqual(workouts.length);
          expect(finiteNonNeg(agg.totalVolumeKg)).toBe(true);
          for (const [key, v] of Object.entries(agg.byExercise)) {
            expect(typeof key).toBe("string");
            expect(finiteNonNeg(v)).toBe(true);
          }
          expect(workouts).toEqual(before);
        },
      ),
      RUNS,
    );
  });

  it("10 000 тренувань: не кидає, обʼєм скінченний", () => {
    // Обсяг, а не складність: 200 довільних тренувань по колу до 10 000,
    // детерміновано й без fc.sample на кожен запис. Стелі часу немає,
    // бо O(n^2) з дешевим внутрішнім циклом у неї вкладався.
    const workouts = tenThousand(workoutArb, 5);
    const agg = calcFizrukPeriodAggregate(workouts, { start: 0 });
    expect(agg.workoutsCount).toBeLessThanOrEqual(workouts.length);
    expect(finiteNonNeg(agg.totalVolumeKg)).toBe(true);
  });
});

/** 10 000 записів: 200 довільних по колу, детерміновано за `seed`. */
function tenThousand<T>(arb: fc.Arbitrary<T>, seed: number): T[] {
  const base = fc.sample(arb, { numRuns: 200, seed });
  return Array.from({ length: 10_000 }, (_, i) => base[i % base.length]!);
}
