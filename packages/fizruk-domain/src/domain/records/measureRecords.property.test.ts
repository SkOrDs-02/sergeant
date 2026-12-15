import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { collectMeasureRecords } from "./measureRecords.js";

const RUNS = { numRuns: 150 };
const NOW = Date.UTC(2026, 10, 25, 12);
const DAY_MS = 86_400_000;

const wildNum = fc.oneof(
  fc.double({ min: -1e12, max: 1e12 }),
  fc.integer({ min: -1000, max: 1000 }),
  fc.constantFrom(Number.NaN, Infinity, -Infinity, 0, -0, 1e12, -1e12),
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

  it("10 000 тренувань без квадратичного часу", () => {
    const workouts = fc.sample(workoutArb, { numRuns: 10_000, seed: 13 });
    const t0 = performance.now();
    collectMeasureRecords(workouts);
    // ponytail: детектор квадратичності, не бенчмарк; стеля з запасом під CI.
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
