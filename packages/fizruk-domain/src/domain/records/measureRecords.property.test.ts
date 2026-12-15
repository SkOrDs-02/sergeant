import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { collectMeasureRecords } from "./measureRecords.js";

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

const isoArb = fc.oneof(
  fc
    .integer({ min: NOW - 60 * DAY_MS, max: NOW })
    .map((ms) => new Date(ms).toISOString()),
  fc.constantFrom("", "garbage"),
);

const itemArb = fc.record(
  {
    exerciseId: fc.constantFrom("plank", "run", "bench", "activity:yoga"),
    nameUk: fc.option(fc.string()),
    type: fc.constantFrom("strength", "time", "distance"),
    measure: fc.constantFrom(
      "weight_reps",
      "reps",
      "time",
      "weight_time",
      "distance_time",
      "weight_distance",
      undefined,
    ),
    durationSec: wildNum,
    distanceM: wildNum,
    sets: fc.array(
      fc.record(
        {
          weightKg: wildNum,
          reps: wildNum,
          durationSec: wildNum,
          distanceM: wildNum,
          done: fc.constantFrom(true, false, null, undefined),
          setType: fc.constantFrom("warmup", null, undefined),
        },
        { requiredKeys: [] },
      ),
      { maxLength: 5 },
    ),
  },
  { requiredKeys: ["exerciseId"] },
);

const workoutArb = fc.record(
  {
    id: fc.string(),
    startedAt: isoArb,
    endedAt: fc.option(isoArb, { nil: undefined }),
    items: fc.array(itemArb, { maxLength: 4 }),
  },
  { requiredKeys: [] },
);

const finiteNonNeg = (n: number) => Number.isFinite(n) && n >= 0;

describe("рекорди часу й дистанції на довільних підходах", () => {
  it("значення, вага і темп скінченні й невідʼємні", () => {
    fc.assert(
      fc.property(fc.array(workoutArb, { maxLength: 15 }), (workouts) => {
        const before = structuredClone(workouts);
        for (const row of collectMeasureRecords(workouts)) {
          const r = row.record;
          expect(r.value).toBeGreaterThan(0);
          expect(finiteNonNeg(r.value)).toBe(true);
          expect(finiteNonNeg(r.weightKg)).toBe(true);
          if (r.bestPaceSecPerKm !== null) {
            expect(finiteNonNeg(r.bestPaceSecPerKm)).toBe(true);
          }
        }
        expect(workouts).toEqual(before);
      }),
      RUNS,
    );
  });

  it("10 000 тренувань: не кидає, рекорди скінченні", () => {
    // Обсяг, а не складність: 200 довільних тренувань по колу до 10 000,
    // детерміновано й без fc.sample на кожен запис. Стелі часу немає,
    // бо O(n^2) з дешевим внутрішнім циклом у неї вкладався.
    const workouts = tenThousand(workoutArb, 13);
    for (const row of collectMeasureRecords(workouts)) {
      expect(finiteNonNeg(row.record.value)).toBe(true);
    }
  });
});

/** 10 000 записів: 200 довільних по колу, детерміновано за `seed`. */
function tenThousand<T>(arb: fc.Arbitrary<T>, seed: number): T[] {
  const base = fc.sample(arb, { numRuns: 200, seed });
  return Array.from({ length: 10_000 }, (_, i) => base[i % base.length]!);
}
