import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { computeDashboardKpis } from "./dashboardKpis.js";
import type { DashboardWorkoutInput } from "./types.js";

const RUNS = { numRuns: 120 };
const NOW = new Date(Date.UTC(2026, 10, 25, 12));
const DAY_MS = 86_400_000;

const wildNum = fc.oneof(
  fc.double({ min: -1e12, max: 1e12 }),
  fc.integer({ min: -1000, max: 1000 }),
  fc.constantFrom(Number.NaN, Infinity, -Infinity, 0, -0, 1e12, -1e12),
);

const isoArb = fc.oneof(
  fc
    .integer({ min: NOW.getTime() - 60 * DAY_MS, max: NOW.getTime() + DAY_MS })
    .map((ms) => new Date(ms).toISOString()),
  fc.constantFrom("", "garbage"),
);

const workoutArb = fc.record(
  {
    startedAt: fc.option(isoArb),
    endedAt: fc.option(isoArb),
    items: fc.array(
      fc.record(
        {
          type: fc.constantFrom("strength", "time", "distance"),
          durationSec: wildNum,
          sets: fc.array(
            fc.record(
              { weightKg: wildNum, reps: wildNum },
              { requiredKeys: [] },
            ),
            { maxLength: 5 },
          ),
        },
        { requiredKeys: ["type"] },
      ),
      { maxLength: 4 },
    ),
  },
  { requiredKeys: [] },
) as fc.Arbitrary<DashboardWorkoutInput>;

const measurementArb = fc.record({
  at: isoArb,
  weightKg: fc.oneof(wildNum, fc.constantFrom("82,5", "80", "", null)),
});

const finiteNonNegInt = (n: number) => Number.isInteger(n) && n >= 0;

describe("KPI дашборда на довільних даних", () => {
  it("лічильники цілі невідʼємні, обʼєм і тривалість скінченні", () => {
    fc.assert(
      fc.property(
        fc.array(workoutArb, { maxLength: 25 }),
        fc.array(measurementArb, { maxLength: 8 }),
        fc.option(fc.integer({ min: -3, max: 10 }), { nil: undefined }),
        (workouts, measurements, target) => {
          const before = structuredClone({ workouts, measurements });
          const k = computeDashboardKpis(workouts, {
            measurements,
            now: NOW,
            ...(target === undefined
              ? {}
              : { weeklyStreakTargetPerWeek: target }),
          });
          for (const n of [
            k.streakDays,
            k.streakWeeks,
            k.currentWeekWorkouts,
            k.weeklyWorkoutsCount,
            k.totalCompletedCount,
            k.avgDurationSec,
            k.weeklyVolumeKg,
          ]) {
            expect(finiteNonNegInt(n)).toBe(true);
          }
          expect(k.streakDays).toBeLessThanOrEqual(365);
          expect(k.totalCompletedCount).toBeLessThanOrEqual(workouts.length);
          if (k.weightChangeKg !== null) {
            expect(Number.isFinite(k.weightChangeKg)).toBe(true);
          }
          expect({ workouts, measurements }).toEqual(before);
        },
      ),
      RUNS,
    );
  });

  it("10 000 тренувань без квадратичного часу", () => {
    const workouts = fc.sample(workoutArb, { numRuns: 10_000, seed: 9 });
    const t0 = performance.now();
    computeDashboardKpis(workouts, { now: NOW });
    // ponytail: детектор квадратичності, не бенчмарк; стеля з запасом під CI.
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
