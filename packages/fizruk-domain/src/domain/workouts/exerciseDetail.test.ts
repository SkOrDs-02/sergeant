import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deviceDayKey, deviceMondayStart } from "@sergeant/shared";

import type { Workout, WorkoutItem } from "../types.js";
import {
  buildLoadCalculatorZones,
  collectExerciseHistory,
  computeExerciseBest,
  computeExerciseCardioTrend,
  computeExerciseWeeklyTrend,
  roundToNearest2_5,
  suggestExerciseNextSet,
} from "./exerciseDetail.js";

function w(id: string, startedAt: string, items: WorkoutItem[]): Workout {
  return {
    id,
    startedAt,
    endedAt: null,
    items,
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
  };
}

function strength(
  id: string,
  exerciseId: string,
  sets: Array<{ weightKg: number; reps: number }>,
): WorkoutItem {
  return {
    id,
    exerciseId,
    nameUk: exerciseId,
    primaryGroup: "quadriceps",
    musclesPrimary: [],
    musclesSecondary: [],
    type: "strength",
    sets,
  };
}

function distance(
  id: string,
  exerciseId: string,
  distanceM: number,
  durationSec: number,
): WorkoutItem {
  return {
    id,
    exerciseId,
    nameUk: exerciseId,
    primaryGroup: "cardio",
    musclesPrimary: [],
    musclesSecondary: [],
    type: "distance",
    distanceM,
    durationSec,
  };
}

describe("roundToNearest2_5", () => {
  it("rounds up / down / to zero", () => {
    expect(roundToNearest2_5(0)).toBe(0);
    expect(roundToNearest2_5(-10)).toBe(0);
    expect(roundToNearest2_5(Infinity)).toBe(0);
    expect(roundToNearest2_5(3.4)).toBe(2.5);
    expect(roundToNearest2_5(3.75)).toBe(5);
    expect(roundToNearest2_5(103)).toBe(102.5);
  });
});

describe("suggestExerciseNextSet", () => {
  it("returns a suggestion for a valid last best set", () => {
    // Подвійна прогресія: до стелі діапазону росте повторення, не вага.
    const s = suggestExerciseNextSet({ weightKg: 100, reps: 5 });
    expect(s).not.toBeNull();
    expect(s!.weightKg).toBe(100);
    expect(s!.reps).toBe(6);
    expect(s!.altWeightKg).toBeGreaterThan(100);
  });

  it("forwards the catalog hint and the soft-mode flag", () => {
    const s = suggestExerciseNextSet(
      { weightKg: 100, reps: 8 },
      { exercise: { equipment: ["barbell"], primaryGroup: "chest" } },
    );
    expect(s!.weightKg).toBe(102.5);
    expect(s!.reps).toBe(5);
    expect(s!.softMode).toBe(false);
  });

  it("returns null for a null/undefined last best set", () => {
    expect(suggestExerciseNextSet(null)).toBeNull();
    expect(suggestExerciseNextSet(undefined)).toBeNull();
  });

  it("returns null when weight or reps are zero", () => {
    expect(suggestExerciseNextSet({ weightKg: 0, reps: 5 })).toBeNull();
    expect(suggestExerciseNextSet({ weightKg: 100, reps: 0 })).toBeNull();
  });
});

describe("collectExerciseHistory", () => {
  it("keeps only matching items, sorted newest-first", () => {
    const ws: Workout[] = [
      w("w_old", "2026-04-01T10:00:00Z", [
        strength("it_a", "squat", [{ weightKg: 100, reps: 5 }]),
        strength("it_b", "bench", [{ weightKg: 60, reps: 8 }]),
      ]),
      w("w_new", "2026-04-20T10:00:00Z", [
        strength("it_c", "squat", [{ weightKg: 110, reps: 3 }]),
      ]),
      w("w_no_match", "2026-04-21T10:00:00Z", [
        strength("it_d", "bench", [{ weightKg: 70, reps: 6 }]),
      ]),
    ];
    const h = collectExerciseHistory(ws, "squat");
    expect(h.map((e) => e.workout.id)).toEqual(["w_new", "w_old"]);
  });

  it("returns an empty list for empty input and falsy id", () => {
    expect(collectExerciseHistory([], "squat")).toEqual([]);
    expect(collectExerciseHistory(null, "squat")).toEqual([]);
    expect(
      collectExerciseHistory([w("x", "2026-04-01T00:00:00Z", [])], ""),
    ).toEqual([]);
  });

  it("sinks items with unparseable startedAt to the bottom", () => {
    const ws: Workout[] = [
      w("w_bad", "not-a-date", [
        strength("it_a", "squat", [{ weightKg: 50, reps: 5 }]),
      ]),
      w("w_ok", "2026-04-05T10:00:00Z", [
        strength("it_b", "squat", [{ weightKg: 60, reps: 5 }]),
      ]),
    ];
    const h = collectExerciseHistory(ws, "squat");
    expect(h[0]!.workout.id).toBe("w_ok");
    expect(h[1]!.workout.id).toBe("w_bad");
  });
});

describe("computeExerciseBest", () => {
  it("вибирає останню силову сесію за моментом і пропускає пошкоджену мітку", () => {
    const recent = "2026-11-01T23:00:00Z";
    const earlier = "2026-11-02T00:30:00+03:00";
    const history = collectExerciseHistory(
      [
        w("earlier", earlier, [
          strength("old-set", "squat", [{ weightKg: 100, reps: 5 }]),
        ]),
        w("invalid", "невідома дата", [
          strength("bad-set", "squat", [{ weightKg: 60, reps: 5 }]),
        ]),
        w("recent", recent, [
          strength("new-set", "squat", [{ weightKg: 80, reps: 5 }]),
        ]),
      ],
      "squat",
    );
    expect(computeExerciseBest(history).lastStrengthAt).toBe(recent);
  });

  it("returns zeroed summary for empty history", () => {
    expect(computeExerciseBest([])).toEqual({
      best1rm: 0,
      bestSet: null,
      lastTop: null,
      isNewPR: false,
      lastStrengthAt: null,
      lastWorkoutBest1rm: 0,
      isRegression: false,
      deltaVsPeakPct: 0,
    });
  });

  it("detects a new PR when the latest workout exceeds prior max", () => {
    // Latest first (matches collectExerciseHistory output order).
    // 110×5 → Epley 128.3; 100×5 → 116.7 (prior best); 105×3 → 115.5.
    const history = [
      {
        workout: w("w_new", "2026-04-20T10:00:00Z", []),
        item: strength("it_new", "squat", [
          { weightKg: 110, reps: 5 },
          { weightKg: 105, reps: 3 },
        ]),
      },
      {
        workout: w("w_old", "2026-04-10T10:00:00Z", []),
        item: strength("it_old", "squat", [{ weightKg: 100, reps: 5 }]),
      },
    ];
    const best = computeExerciseBest(history);
    expect(best.isNewPR).toBe(true);
    expect(best.best1rm).toBeGreaterThan(0);
    expect(best.bestSet?.weightKg).toBe(110);
    expect(best.lastTop?.weightKg).toBe(110);
  });

  it("lastTop лишається визначеним, коли всі підходи понад кеп Еплі", () => {
    const history = [
      {
        workout: w("w_new", "2026-04-20T10:00:00Z", []),
        item: strength("it_new", "curl", [
          { weightKg: 12.5, reps: 11 },
          { weightKg: 12.5, reps: 13 },
        ]),
      },
    ];
    expect(computeExerciseBest(history).lastTop).toMatchObject({
      weightKg: 12.5,
      reps: 13,
    });
  });

  it("does NOT flag a PR when the latest workout matches prior max", () => {
    const history = [
      {
        workout: w("w_new", "2026-04-20T10:00:00Z", []),
        item: strength("it_new", "squat", [{ weightKg: 100, reps: 5 }]),
      },
      {
        workout: w("w_old", "2026-04-10T10:00:00Z", []),
        item: strength("it_old", "squat", [{ weightKg: 100, reps: 5 }]),
      },
    ];
    const best = computeExerciseBest(history);
    expect(best.isNewPR).toBe(false);
  });

  it("skips non-strength items when computing 1RM", () => {
    const history = [
      {
        workout: w("w", "2026-04-20T10:00:00Z", []),
        item: distance("it", "run", 5000, 1500),
      },
    ];
    expect(computeExerciseBest(history)).toEqual({
      best1rm: 0,
      bestSet: null,
      lastTop: null,
      isNewPR: false,
      lastStrengthAt: null,
      lastWorkoutBest1rm: 0,
      isRegression: false,
      deltaVsPeakPct: 0,
    });
  });
});

describe("computeExerciseWeeklyTrend", () => {
  // ADR-0078: тренування — персональний запис, тож тиждень (як і день) рахується
  // за годинником ПРИСТРОЮ, а не Києва. Пояс пристрою емулюємо через
  // `process.env["TZ"]` (той самий прийом, що в dashboardKpis/weeklyStreak тестах);
  // за замовчуванням закріплюємо Київ, щоб файл не залежав від поясу раннера.
  const originalTz = process.env["TZ"];
  beforeEach(() => {
    process.env["TZ"] = "Europe/Kyiv";
  });
  afterEach(() => {
    if (originalTz === undefined) delete process.env["TZ"];
    else process.env["TZ"] = originalTz;
  });

  function trendFor(...startedAt: string[]) {
    return computeExerciseWeeklyTrend(
      startedAt.map((iso, i) => ({
        workout: w(`w${i}`, iso, []),
        item: strength(`i${i}`, "squat", [{ weightKg: 60 + i, reps: 5 }]),
      })),
    ).rmPoints;
  }

  it("splits Sun 23:30 vs Mon 00:30 (device = Kyiv) into separate week buckets", () => {
    const history = [
      {
        // Mon 2026-06-08 00:30 Kyiv (EEST, UTC+3) → bucket 2026-06-08
        workout: w("w_mon", "2026-06-07T21:30:00Z", []),
        item: strength("i_mon", "squat", [{ weightKg: 60, reps: 5 }]),
      },
      {
        // Sun 2026-06-07 23:30 Kyiv → bucket 2026-06-01
        workout: w("w_sun", "2026-06-07T20:30:00Z", []),
        item: strength("i_sun", "squat", [{ weightKg: 100, reps: 1 }]),
      },
    ];
    const { rmPoints } = computeExerciseWeeklyTrend(history);
    expect(rmPoints.map((p) => p.weekKey)).toEqual([
      "2026-06-01",
      "2026-06-08",
    ]);
    // Підпис показує день місяця понеділка тижня.
    expect(rmPoints[0]!.dateLabel).toMatch(/^1\s/);
    expect(rmPoints[1]!.dateLabel).toMatch(/^8\s/);
  });

  // Регресія ADR-0078: ключ тижня був `toKyivISODate(kyivMondayStartMs(t))`, тож
  // вебівський графік (пристрій) і мобільний (Київ) клали одне тренування у різні
  // тижні поблизу півночі нд/пн поза Києвом.
  describe("device clock outside Kyiv (ADR-0078)", () => {
    it("Mexico City (UTC-6): Sun 21:00 local stays in the previous week even though Kyiv is already Monday", () => {
      process.env["TZ"] = "America/Mexico_City";
      // 2026-06-08T03:00Z = Sun 2026-06-07 21:00 Mexico City = Mon 06:00 Kyiv.
      const rm = trendFor("2026-06-08T03:00:00Z");
      expect(rm.map((p) => p.weekKey)).toEqual(["2026-06-01"]);
      expect(rm[0]!.dateLabel).toMatch(/^1\s/);
    });

    it("Tokyo (UTC+9): Mon 01:00 local starts the new week even though Kyiv is still Sunday", () => {
      process.env["TZ"] = "Asia/Tokyo";
      // 2026-06-07T16:00Z = Mon 2026-06-08 01:00 Tokyo = Sun 19:00 Kyiv.
      const rm = trendFor("2026-06-07T16:00:00Z");
      expect(rm.map((p) => p.weekKey)).toEqual(["2026-06-08"]);
      // Підпис — понеділок пристрою (8), а не київська доба (7).
      expect(rm[0]!.dateLabel).toMatch(/^8\s/);
    });

    it("Tokyo: Sun 23:30 and Mon 00:30 local are two buckets (Kyiv would merge them into one)", () => {
      process.env["TZ"] = "Asia/Tokyo";
      // 14:30Z = Sun 23:30 Tokyo, 15:30Z = Mon 00:30 Tokyo; обидва — нд 17:30/18:30 Kyiv.
      const rm = trendFor("2026-06-07T14:30:00Z", "2026-06-07T15:30:00Z");
      expect(rm.map((p) => p.weekKey)).toEqual(["2026-06-01", "2026-06-08"]);
    });

    it("New York: spring-forward Sunday (2026-03-08) stays in its device week", () => {
      process.env["TZ"] = "America/New_York";
      // Sun 2026-03-08 20:00 EDT = 2026-03-09T00:00Z; Mon 2026-03-09 00:30 EDT = 04:30Z.
      const rm = trendFor("2026-03-09T00:00:00Z", "2026-03-09T04:30:00Z");
      expect(rm.map((p) => p.weekKey)).toEqual(["2026-03-02", "2026-03-09"]);
    });

    it.each([
      "Europe/Kyiv",
      "America/Mexico_City",
      "Asia/Tokyo",
      "Pacific/Auckland",
      "UTC",
    ])(
      "%s: weekKey equals the shared device helpers for instants around Sun/Mon midnight",
      (tz) => {
        process.env["TZ"] = tz;
        const instants = [
          "2026-06-07T14:30:00Z",
          "2026-06-07T21:30:00Z",
          "2026-06-08T03:00:00Z",
          "2026-06-08T12:00:00Z",
          "2026-06-14T22:30:00Z",
        ];
        for (const iso of instants) {
          const [point] = trendFor(iso);
          expect(point!.weekKey).toBe(
            deviceDayKey(deviceMondayStart(Date.parse(iso))),
          );
        }
      },
    );
  });

  // DST week: Kyiv springs forward Sun 2026-03-29 03:00 EET → 04:00 EEST.
  it("keeps the spring-forward DST Sunday inside its week bucket (device = Kyiv)", () => {
    const history = [
      {
        // Sun 2026-03-29 23:30 Kyiv (EEST) → bucket Mon 2026-03-23
        workout: w("w_dst", "2026-03-29T20:30:00Z", []),
        item: strength("i_dst", "squat", [{ weightKg: 80, reps: 3 }]),
      },
    ];
    const { rmPoints } = computeExerciseWeeklyTrend(history);
    expect(rmPoints.map((p) => p.weekKey)).toEqual(["2026-03-23"]);
  });

  it("buckets sessions by Monday and caps at 12 weeks", () => {
    const history = [
      {
        // Wed 2026-04-08 groups with Mon 2026-04-06
        workout: w("w1", "2026-04-08T12:00:00Z", []),
        item: strength("i1", "squat", [
          { weightKg: 100, reps: 5 },
          { weightKg: 90, reps: 8 },
        ]),
      },
      {
        // Thu 2026-04-09 — same week
        workout: w("w2", "2026-04-09T12:00:00Z", []),
        item: strength("i2", "squat", [{ weightKg: 110, reps: 3 }]),
      },
      {
        // Mon 2026-04-13 — next week
        workout: w("w3", "2026-04-13T12:00:00Z", []),
        item: strength("i3", "squat", [{ weightKg: 120, reps: 2 }]),
      },
    ];
    const { rmPoints, volPoints } = computeExerciseWeeklyTrend(history);
    expect(rmPoints).toHaveLength(2);
    expect(volPoints).toHaveLength(2);
    // Buckets are sorted ascending by week key.
    expect(rmPoints[0]!.weekKey < rmPoints[1]!.weekKey).toBe(true);
    // Second week max 1RM ≥ first week.
    expect(rmPoints[1]!.value).toBeGreaterThanOrEqual(rmPoints[0]!.value);
    // Volume is sum of weight × reps inside the bucket.
    expect(volPoints[0]!.value).toBe(100 * 5 + 90 * 8 + 110 * 3);
    expect(volPoints[1]!.value).toBe(120 * 2);
  });

  it("drops non-strength or malformed entries", () => {
    const history = [
      {
        workout: w("bad", "not-a-date", []),
        item: strength("x", "squat", [{ weightKg: 100, reps: 5 }]),
      },
      {
        workout: w("cardio", "2026-04-10T10:00:00Z", []),
        item: distance("r", "squat", 3000, 900),
      },
    ];
    const { rmPoints, volPoints } = computeExerciseWeeklyTrend(history);
    expect(rmPoints).toEqual([]);
    expect(volPoints).toEqual([]);
  });

  it("у тижневому тоннажі враховує тільки виконані підходи з вагою", () => {
    const startedAt = "2026-04-10T10:00:00Z";
    const strengthItem = strength("loaded", "squat", [
      { weightKg: 80, reps: 5 },
    ]);
    const history = [
      {
        workout: w("without-date", "", []),
        item: strength("missing", "squat", [{ weightKg: 100, reps: 5 }]),
      },
      {
        workout: w("reps-only", startedAt, []),
        item: {
          ...strength("reps", "squat", [{ weightKg: 100, reps: 5 }]),
          measure: "reps" as const,
        },
      },
      {
        workout: w("valid", startedAt, []),
        item: {
          ...strengthItem,
          sets: [
            { weightKg: 160, reps: 3, done: false },
            { weightKg: 80, reps: 5 },
          ],
        },
      },
    ];
    const { rmPoints, volPoints } = computeExerciseWeeklyTrend(history);
    expect(rmPoints.map(({ value }) => value)).toEqual([93]);
    expect(volPoints.map(({ value }) => value)).toEqual([400]);
  });
});

describe("computeExerciseCardioTrend", () => {
  it("emits oldest-first points with pace and distance", () => {
    // History comes newest-first.
    const history = [
      {
        workout: w("w2", "2026-04-20T10:00:00Z", []),
        item: distance("i2", "run", 6000, 1800),
      },
      {
        workout: w("w1", "2026-04-10T10:00:00Z", []),
        item: distance("i1", "run", 5000, 1500),
      },
    ];
    const { pacePoints, distPoints } = computeExerciseCardioTrend(history);
    expect(pacePoints).toHaveLength(2);
    expect(distPoints).toHaveLength(2);
    expect(distPoints[0]!.value).toBe(5);
    expect(distPoints[1]!.value).toBe(6);
    // 5 km in 25 min = 5 min/km.
    expect(pacePoints[0]!.value).toBeCloseTo(5, 1);
  });

  it("skips sessions without a positive distance+duration pair", () => {
    const history = [
      {
        workout: w("w1", "2026-04-10T10:00:00Z", []),
        item: distance("i1", "run", 0, 1500),
      },
      {
        workout: w("w2", "2026-04-20T10:00:00Z", []),
        item: distance("i2", "run", 5000, 0),
      },
    ];
    expect(computeExerciseCardioTrend(history)).toEqual({
      pacePoints: [],
      distPoints: [],
    });
  });

  it("пропускає силові, недатовані й пошкоджені записи у графіку кардіо", () => {
    const history = [
      {
        workout: w("valid", "2026-04-20T10:00:00Z", []),
        item: distance("run", "run", 2000, 660),
      },
      {
        workout: w("undated", "", []),
        item: distance("missing-date", "run", 1000, 250),
      },
      {
        workout: w("invalid", "некоректна дата", []),
        item: distance("invalid-date", "run", 1000, 300),
      },
      {
        workout: w("strength", "2026-04-10T10:00:00Z", []),
        item: strength("loaded-run", "run", [{ weightKg: 80, reps: 5 }]),
      },
    ];
    const { pacePoints, distPoints } = computeExerciseCardioTrend(history);
    expect(pacePoints.map(({ value }) => value)).toEqual([5.5]);
    expect(distPoints.map(({ value }) => value)).toEqual([2]);
  });
});

describe("date label fallback (minimal-ICU runtime)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("falls back to host-local DD.MM when toLocaleDateString throws", () => {
    vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(() => {
      throw new Error("no ICU data");
    });
    const history = [
      {
        workout: w("w1", "2026-04-08T12:00:00Z", []),
        item: strength("i1", "squat", [{ weightKg: 100, reps: 5 }]),
      },
    ];
    const { rmPoints } = computeExerciseWeeklyTrend(history);
    expect(rmPoints[0]!.dateLabel).toMatch(/^\d{2}\.\d{2}$/);
  });
});

describe("buildLoadCalculatorZones", () => {
  it("returns [] for non-positive 1RM", () => {
    expect(buildLoadCalculatorZones(0)).toEqual([]);
    expect(buildLoadCalculatorZones(-10)).toEqual([]);
  });

  it("rounds to 2.5 kg and produces all three zones", () => {
    const zones = buildLoadCalculatorZones(100);
    expect(zones.map((z) => z.tone)).toEqual([
      "strength",
      "hypertrophy",
      "endurance",
    ]);
    const strengthEntries = zones[0]!.entries;
    expect(strengthEntries[0]).toEqual({ percent: 95, kg: 95 });
    expect(strengthEntries[1]).toEqual({ percent: 90, kg: 90 });
    expect(strengthEntries[2]).toEqual({ percent: 85, kg: 85 });
    // Fractional % → rounded 2.5 step.
    const hyper = zones[1]!.entries;
    expect(hyper.find((e) => e.percent === 75)?.kg).toBe(75);
  });
});
