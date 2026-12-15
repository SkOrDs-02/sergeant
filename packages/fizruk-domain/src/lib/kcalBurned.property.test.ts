import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { ActivityIntensity } from "../data/activities.js";
import { computeKcalBurned, computeWorkoutKcalBurned } from "./kcalBurned.js";

const RUNS = { numRuns: 60 };
const NOW = Date.UTC(2026, 10, 25, 12);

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
    .integer({ min: NOW - 3 * 3_600_000, max: NOW + 3 * 3_600_000 })
    .map((ms) => new Date(ms).toISOString()),
  fc.constantFrom("", "garbage"),
);

const itemArb = fc.record(
  {
    type: fc.constantFrom("strength", "time", "distance"),
    exerciseId: fc.oneof(
      fc.constantFrom(
        "bench_press_barbell",
        "activity:yoga",
        "activity:nope",
        "constructor",
        "",
      ),
      fc.string(),
    ),
    met: wildNum,
    durationSec: wildNum,
    sets: fc.array(
      fc.record(
        {
          weightKg: wildNum,
          reps: wildNum,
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
    kcalBurned: wildNum,
    items: fc.array(itemArb, { maxLength: 5 }),
  },
  { requiredKeys: [] },
);

const nullOrFiniteNonNeg = (n: number | null) =>
  n === null || (Number.isFinite(n) && n >= 0);

describe("калорії на довільних входах", () => {
  it("computeKcalBurned: null або скінченне невідʼємне", () => {
    fc.assert(
      fc.property(
        wildNum,
        fc.option(wildNum),
        wildNum,
        fc.constantFrom<ActivityIntensity | undefined>(
          "easy",
          "normal",
          "hard",
          undefined,
        ),
        (met, weightKg, durationSec, intensity) => {
          expect(
            nullOrFiniteNonNeg(
              computeKcalBurned({ met, weightKg, durationSec, intensity }),
            ),
          ).toBe(true);
        },
      ),
      RUNS,
    );
  });

  it("computeWorkoutKcalBurned: null або скінченне невідʼємне, вхід не мутується", () => {
    fc.assert(
      fc.property(workoutArb, fc.option(wildNum), (workout, weightKg) => {
        const before = structuredClone(workout);
        expect(
          nullOrFiniteNonNeg(
            computeWorkoutKcalBurned(workout as never, weightKg),
          ),
        ).toBe(true);
        expect(workout).toEqual(before);
      }),
      RUNS,
    );
  });

  it("10 000 вправ в одному тренуванні: не кидає, ккал скінченні", () => {
    // Обсяг, а не складність: 200 довільних тренувань по колу до 10 000,
    // детерміновано й без fc.sample на кожен запис. Стелі часу немає,
    // бо O(n^2) з дешевим внутрішнім циклом у неї вкладався.
    const items = tenThousand(itemArb, 11);
    const kcal = computeWorkoutKcalBurned(
      {
        startedAt: new Date(NOW - 3_600_000).toISOString(),
        endedAt: new Date(NOW).toISOString(),
        items: items as never,
      },
      80,
    );
    expect(kcal == null || (Number.isFinite(kcal) && kcal >= 0)).toBe(true);
  });
});

/** 10 000 записів: 200 довільних по колу, детерміновано за `seed`. */
function tenThousand<T>(arb: fc.Arbitrary<T>, seed: number): T[] {
  const base = fc.sample(arb, { numRuns: 200, seed });
  return Array.from({ length: 10_000 }, (_, i) => base[i % base.length]!);
}
