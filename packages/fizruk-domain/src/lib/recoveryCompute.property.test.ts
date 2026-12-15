import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  computeRecoveryBy,
  computeWellbeingSignal,
  loadPointsForItem,
  overallRecoveryLabel,
} from "./recoveryCompute.js";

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
    .integer({ min: NOW - 30 * DAY_MS, max: NOW + 2 * DAY_MS })
    .map((ms) => new Date(ms).toISOString()),
  fc.constantFrom("", "garbage"),
);

const muscleArb = fc.constantFrom(
  "chest",
  "quadriceps",
  "__proto__",
  "constructor",
  "toString",
);

const itemArb = fc.record(
  {
    type: fc.constantFrom("strength", "time", "distance", "other"),
    musclesPrimary: fc.array(muscleArb, { maxLength: 3 }),
    musclesSecondary: fc.array(muscleArb, { maxLength: 2 }),
    durationSec: wildNum,
    distanceM: wildNum,
    sets: fc.array(
      fc.record(
        {
          weightKg: wildNum,
          reps: wildNum,
          durationSec: wildNum,
          distanceM: wildNum,
          done: fc.constantFrom(true, false, undefined),
        },
        { requiredKeys: [] },
      ),
      { maxLength: 5 },
    ),
  },
  { requiredKeys: ["type"] },
);

const workoutArb = fc.record(
  {
    startedAt: isoArb,
    endedAt: fc.option(isoArb),
    planned: fc.boolean(),
    items: fc.array(itemArb, { maxLength: 4 }),
  },
  { requiredKeys: [] },
);

const logArb = fc.record(
  { at: isoArb, sleepHours: wildNum, energyLevel: wildNum },
  { requiredKeys: [] },
);

const finiteNonNeg = (n: number) => Number.isFinite(n) && n >= 0;

describe("відновлення на довільних тренуваннях", () => {
  it("навантаження скінченне й невідʼємне, прототип не забруднюється", () => {
    fc.assert(
      fc.property(
        fc.array(workoutArb, { maxLength: 15 }),
        fc.array(logArb, { maxLength: 5 }),
        (workouts, logs) => {
          const before = structuredClone({ workouts, logs });
          const by = computeRecoveryBy(
            workouts as never,
            { chest: "Груди" },
            NOW,
            logs as never,
          );
          for (const id of Object.keys(by)) {
            const row = by[id]!;
            expect(row.id).toBe(id);
            expect(finiteNonNeg(row.load7d)).toBe(true);
            expect(finiteNonNeg(row.load14d ?? 0)).toBe(true);
            expect(finiteNonNeg(row.fatigue)).toBe(true);
            if (row.daysSince !== null) {
              expect(Number.isInteger(row.daysSince)).toBe(true);
              expect(row.daysSince).toBeGreaterThanOrEqual(0);
            }
            expect(["green", "yellow", "red"]).toContain(row.status);
          }
          expect(Object.prototype).not.toHaveProperty("lastAt");
          expect(Object.prototype).not.toHaveProperty("fatigue");
          expect(Object.keys(Object)).not.toContain("fatigue");
          expect([
            "Немає даних",
            "Відновлення",
            "Часткове відновлення",
            "Готовий до тренування",
          ]).toContain(overallRecoveryLabel(workouts as never, {}, NOW));
          for (const w of workouts) {
            for (const it of w.items ?? []) {
              expect(finiteNonNeg(loadPointsForItem(it as never))).toBe(true);
            }
          }
          const m = computeWellbeingSignal(logs as never, NOW).multiplier;
          expect(m).toBeGreaterThanOrEqual(0.7);
          expect(m).toBeLessThanOrEqual(1.4);
          expect({ workouts, logs }).toEqual(before);
        },
      ),
      RUNS,
    );
  });

  it("10 000 тренувань: не кидає, навантаження скінченні", () => {
    // Обсяг, а не складність: 200 довільних тренувань по колу до 10 000,
    // детерміновано й без fc.sample на кожен запис. Стелі часу немає,
    // бо O(n^2) з дешевим внутрішнім циклом у неї вкладався.
    const by = computeRecoveryBy(tenThousand(workoutArb, 3) as never, {}, NOW);
    for (const row of Object.values(by)) {
      expect(finiteNonNeg(row.load7d)).toBe(true);
      expect(finiteNonNeg(row.fatigue)).toBe(true);
    }
  });
});

/** 10 000 записів: 200 довільних по колу, детерміновано за `seed`. */
function tenThousand<T>(arb: fc.Arbitrary<T>, seed: number): T[] {
  const base = fc.sample(arb, { numRuns: 200, seed });
  return Array.from({ length: 10_000 }, (_, i) => base[i % base.length]!);
}
