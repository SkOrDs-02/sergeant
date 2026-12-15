import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { lastExercisePlan } from "./lastPlan.js";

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

describe("план шаблону з історії на довільних підходах", () => {
  it("null або скінченні невідʼємні числа, min ≤ max, ваги за підходами", () => {
    fc.assert(
      fc.property(
        fc.array(workoutArb, { maxLength: 15 }),
        fc.constantFrom("plank", "bench", "missing"),
        (workouts, id) => {
          const plan = lastExercisePlan(workouts, id);
          if (!plan) return;
          expect(plan.sets).toBe(plan.weightsKg.length);
          expect(plan.sets).toBeGreaterThan(0);
          const [lo, hi] =
            plan.kind === "time"
              ? [plan.secMin, plan.secMax]
              : [plan.repsMin, plan.repsMax];
          for (const n of [lo, hi, plan.weightKg, plan.weightMinKg]) {
            expect(finiteNonNeg(n)).toBe(true);
          }
          expect(lo).toBeLessThanOrEqual(hi);
          expect(plan.weightMinKg).toBeLessThanOrEqual(plan.weightKg);
        },
      ),
      RUNS,
    );
  });

  it("10 000 тренувань: не кидає, план скінченний", () => {
    // Обсяг, а не складність: 200 довільних тренувань по колу до 10 000,
    // детерміновано й без fc.sample на кожен запис. Стелі часу немає,
    // бо O(n^2) з дешевим внутрішнім циклом у неї вкладався.
    const plan = lastExercisePlan(tenThousand(workoutArb, 13), "bench");
    if (plan) expect(finiteNonNeg(plan.weightKg)).toBe(true);
  });
});

/** 10 000 записів: 200 довільних по колу, детерміновано за `seed`. */
function tenThousand<T>(arb: fc.Arbitrary<T>, seed: number): T[] {
  const base = fc.sample(arb, { numRuns: 200, seed });
  return Array.from({ length: 10_000 }, (_, i) => base[i % base.length]!);
}
