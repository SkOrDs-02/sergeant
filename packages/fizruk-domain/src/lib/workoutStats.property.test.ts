import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  countConsecutiveEasings,
  epley1rm,
  epley1rmClamped,
  getExercisePR,
  itemTonnageKg,
  progressionTopSet,
  suggestNextSet,
  totalCompletedVolumeKg,
  weeklyVolumeSeriesNow,
  workoutDurationSec,
  workoutTonnageKg,
} from "./workoutStats.js";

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
    .integer({ min: NOW - 60 * DAY_MS, max: NOW + 10 * DAY_MS })
    .map((ms) => new Date(ms).toISOString()),
  fc.constantFrom("", "garbage"),
);

const setArb = fc.record(
  {
    weightKg: wildNum,
    reps: wildNum,
    durationSec: wildNum,
    distanceM: wildNum,
    done: fc.constantFrom(true, false, null, undefined),
    setType: fc.constantFrom("warmup", "drop", "failure", null, undefined),
  },
  { requiredKeys: [] },
);

const itemArb = fc.record(
  {
    exerciseId: fc.constantFrom("bench", "squat", "plank", "constructor"),
    type: fc.constantFrom("strength", "time", "distance", undefined),
    measure: fc.constantFrom("weight_reps", "reps", "time", undefined),
    chosenVariant: fc.constantFrom("easier", "planned", "harder", undefined),
    sets: fc.array(setArb, { maxLength: 6 }),
  },
  { requiredKeys: ["exerciseId"] },
);

const workoutArb = fc.record(
  {
    startedAt: isoArb,
    endedAt: fc.option(isoArb),
    items: fc.array(itemArb, { maxLength: 4 }),
  },
  { requiredKeys: [] },
);

const finiteNonNeg = (n: number) => Number.isFinite(n) && n >= 0;

describe("Еплі на довільних числах", () => {
  it("скінченне й невідʼємне", () => {
    fc.assert(
      fc.property(wildNum, wildNum, (w, r) => {
        expect(finiteNonNeg(epley1rm(w, r))).toBe(true);
        expect(finiteNonNeg(epley1rmClamped({ weightKg: w, reps: r }))).toBe(
          true,
        );
      }),
      RUNS,
    );
  });
});

describe("suggestNextSet на довільних числах", () => {
  it("null або скінченні невідʼємні кг і повтори, полегшення не важче за план", () => {
    fc.assert(
      fc.property(
        setArb,
        fc.record(
          {
            returnMode: fc.boolean(),
            reductionPct: wildNum,
            weightStepAllowed: fc.boolean(),
            reference1rm: wildNum,
            returnReason: fc.constantFrom("layoff", "injury", null),
          },
          { requiredKeys: [] },
        ),
        fc.record({ sleep: wildNum, soreness: wildNum }, { requiredKeys: [] }),
        (last, aging, readiness) => {
          const before = structuredClone({ last, aging, readiness });
          const s = suggestNextSet(last, { aging, readiness });
          expect({ last, aging, readiness }).toEqual(before);
          if (!s) return;
          for (const n of [s.weightKg, s.reps, s.altWeightKg, s.altReps]) {
            if (n !== undefined) expect(finiteNonNeg(n)).toBe(true);
          }
          if (s.easedWeightKg !== undefined) {
            expect(finiteNonNeg(s.easedWeightKg)).toBe(true);
            expect(s.easedWeightKg).toBeLessThanOrEqual(s.weightKg);
          }
          if (aging.returnMode) {
            expect(s.weightKg).toBeLessThanOrEqual(
              Math.max(Number(last.weightKg), 0) + 5,
            );
          }
        },
      ),
      RUNS,
    );
  });
});

describe("тоннаж, PR і тривалість на довільних тренуваннях", () => {
  it("скінченні й невідʼємні, вхід не мутується", () => {
    fc.assert(
      fc.property(fc.array(workoutArb, { maxLength: 20 }), (workouts) => {
        const before = structuredClone(workouts);
        for (const w of workouts) {
          expect(finiteNonNeg(workoutTonnageKg(w))).toBe(true);
          expect(finiteNonNeg(workoutDurationSec(w, NOW))).toBe(true);
          for (const it of w.items ?? []) {
            expect(finiteNonNeg(itemTonnageKg(it))).toBe(true);
            const top = progressionTopSet(it.sets);
            if (top) expect(it.sets).toContain(top);
          }
        }
        expect(finiteNonNeg(totalCompletedVolumeKg(workouts))).toBe(true);
        const pr = getExercisePR(workouts, "bench");
        expect(finiteNonNeg(pr.best1rm)).toBe(true);
        const series = weeklyVolumeSeriesNow(workouts, NOW);
        expect(series.volumeKg).toHaveLength(7);
        expect(series.volumeKg.every(finiteNonNeg)).toBe(true);
        const streak = countConsecutiveEasings(workouts, "bench");
        expect(Number.isInteger(streak) && streak >= 0).toBe(true);
        expect(streak).toBeLessThanOrEqual(workouts.length);
        expect(workouts).toEqual(before);
      }),
      RUNS,
    );
  });

  it("10 000 тренувань: не кидає, результати скінченні", () => {
    // Обсяг, а не складність: 200 довільних тренувань по колу до 10 000,
    // детерміновано й без fc.sample на кожен запис. Стелі часу немає,
    // бо O(n^2) з дешевим внутрішнім циклом у неї вкладався.
    const workouts = tenThousand(workoutArb, 7);
    expect(finiteNonNeg(totalCompletedVolumeKg(workouts))).toBe(true);
    expect(
      weeklyVolumeSeriesNow(workouts, NOW).volumeKg.every(finiteNonNeg),
    ).toBe(true);
    expect(finiteNonNeg(getExercisePR(workouts, "bench").best1rm)).toBe(true);
    expect(countConsecutiveEasings(workouts, "bench")).toBeLessThanOrEqual(
      workouts.length,
    );
  });
});

/** 10 000 записів: 200 довільних по колу, детерміновано за `seed`. */
function tenThousand<T>(arb: fc.Arbitrary<T>, seed: number): T[] {
  const base = fc.sample(arb, { numRuns: 200, seed });
  return Array.from({ length: 10_000 }, (_, i) => base[i % base.length]!);
}
