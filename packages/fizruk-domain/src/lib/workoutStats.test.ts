import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyReadiness,
  compareIsoDesc,
  countConsecutiveEasings,
  EASING_STREAK_THRESHOLD,
  completedWorkoutsCount,
  countCompletedInCurrentWeek,
  epley1rm,
  formatCompactKg,
  getExercisePR,
  itemTonnageKg,
  personalRecordsExerciseCount,
  progressionTopSet,
  suggestNextSet,
  targetRepRange,
  totalCompletedVolumeKg,
  weightStepKg,
  workoutDurationSec,
  workoutTonnageKg,
  weeklyVolumeSeriesNow,
} from "./workoutStats";
import { computeOneRmAging } from "../domain/workouts/oneRmAging";

const ORIGINAL_TZ = process.env["TZ"];
function setDeviceTz(tz: string | undefined) {
  if (tz === undefined) delete process.env["TZ"];
  else process.env["TZ"] = tz;
}

describe("epley1rm", () => {
  it("returns 0 for nullish, zero, or negative inputs", () => {
    expect(epley1rm(null, 5)).toBe(0);
    expect(epley1rm(100, undefined)).toBe(0);
    expect(epley1rm(-100, 5)).toBe(0);
    expect(epley1rm(100, -1)).toBe(0);
  });

  it("estimates 1RM for positive weight and reps", () => {
    expect(epley1rm(100, 5)).toBeCloseTo(100 * (1 + 5 / 30));
  });

  it("один повтор — це і є максимум: 100×1 = 100, а не 103.33", () => {
    expect(epley1rm(100, 1)).toBe(100);
    expect(epley1rm(100, 2)).toBeCloseTo(100 * (1 + 2 / 30));
  });

  it("excludes sets above the 10-rep safety cap", () => {
    expect(epley1rm(40, 10)).toBeGreaterThan(0);
    expect(epley1rm(40, 11)).toBe(0);
    expect(epley1rm(40, 20)).toBe(0);
  });
});

describe("workoutTonnageKg", () => {
  it("sums strength sets", () => {
    const w = {
      items: [
        {
          type: "strength",
          sets: [
            { weightKg: 50, reps: 10 },
            { weightKg: 50, reps: 8 },
          ],
        },
      ],
    };
    expect(workoutTonnageKg(w)).toBe(50 * 10 + 50 * 8);
  });

  it("returns 0 for empty", () => {
    expect(workoutTonnageKg({ items: [] })).toBe(0);
  });

  it("ignores null workouts, non-strength items, and missing sets", () => {
    expect(workoutTonnageKg(null)).toBe(0);
    expect(
      workoutTonnageKg({
        items: [
          { type: "distance", sets: [{ weightKg: 100, reps: 100 }] },
          { type: "strength" },
        ],
      }),
    ).toBe(0);
  });
});

describe("workoutDurationSec", () => {
  it("returns 0 without startedAt", () => {
    expect(workoutDurationSec({})).toBe(0);
  });

  it("returns 0 for null/undefined workout", () => {
    expect(workoutDurationSec(null)).toBe(0);
    expect(workoutDurationSec(undefined)).toBe(0);
  });

  it("returns 0 when startedAt is unparsable", () => {
    expect(workoutDurationSec({ startedAt: "not-a-date" })).toBe(0);
  });

  it("clamps negative elapsed time to 0", () => {
    expect(
      workoutDurationSec({
        startedAt: "2026-01-01T10:05:00Z",
        endedAt: "2026-01-01T10:00:00Z",
      }),
    ).toBe(0);
  });

  it("computes elapsed seconds between startedAt and endedAt", () => {
    expect(
      workoutDurationSec({
        startedAt: "2026-01-01T10:00:00Z",
        endedAt: "2026-01-01T10:01:30Z",
      }),
    ).toBe(90);
  });

  it("falls back to Date.now() when endedAt is missing (in-progress workout)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T10:05:00Z"));
    expect(workoutDurationSec({ startedAt: "2026-01-01T10:00:00Z" })).toBe(300);
    vi.useRealTimers();
  });
});

describe("personalRecordsExerciseCount", () => {
  it("враховує старі підходи на час і нові на дистанцію, окрім розминки та чернеток", () => {
    const plank = {
      exerciseId: "plank",
      type: "time",
      sets: [{ durationSec: 60 }],
    };
    expect(
      personalRecordsExerciseCount([
        {},
        { items: [plank] },
        {
          items: [
            plank,
            {
              exerciseId: "carry",
              measure: "weight_distance",
              sets: [{ weightKg: 20, distanceM: 40, done: true }],
            },
            {
              exerciseId: "row",
              type: "distance",
              sets: [
                { distanceM: 100, done: false },
                { distanceM: 50, setType: "warmup", done: true },
              ],
            },
          ],
        },
      ]),
    ).toBe(2);
    expect(personalRecordsExerciseCount(undefined)).toBe(0);
  });

  it("рахує вправу один раз незалежно від її збереженого ідентифікатора", () => {
    const sets = [
      { weightKg: 50, reps: 8 },
      { weightKg: 40, reps: 9 },
    ];
    expect(
      personalRecordsExerciseCount([
        { items: [{ exerciseId: "toString", type: "strength", sets }] },
        { items: [{ exerciseId: "toString", type: "strength", sets }] },
      ]),
    ).toBe(1);
  });

  it("counts distinct exercises with strength sets", () => {
    const workouts = [
      {
        items: [
          {
            exerciseId: "a",
            type: "strength",
            sets: [{ weightKg: 50, reps: 10 }],
          },
          {
            exerciseId: "b",
            type: "strength",
            sets: [{ weightKg: 50, reps: 5 }],
          },
        ],
      },
    ];
    expect(personalRecordsExerciseCount(workouts)).toBe(2);
  });

  it("ignores missing ids, non-strength items, and zero-load sets", () => {
    const workouts = [
      {
        items: [
          {
            exerciseId: "",
            type: "strength",
            sets: [{ weightKg: 50, reps: 5 }],
          },
          {
            exerciseId: "run",
            type: "distance",
            sets: [{ weightKg: 50, reps: 5 }],
          },
          {
            exerciseId: "bench",
            type: "strength",
            sets: [{ weightKg: 0, reps: 0 }],
          },
        ],
      },
    ];

    expect(personalRecordsExerciseCount(workouts)).toBe(0);
  });
});

describe("weeklyVolumeSeriesNow", () => {
  beforeEach(() => {
    // ADR-0078: тиждень — за годинником пристрою; пристрій у Києві.
    setDeviceTz("Europe/Kyiv");
  });
  afterEach(() => {
    vi.useRealTimers();
    setDeviceTz(ORIGINAL_TZ);
  });

  it("returns 7 volume slots", () => {
    const { volumeKg } = weeklyVolumeSeriesNow([]);
    expect(volumeKg).toHaveLength(7);
  });

  it("skips incomplete and malformed workout rows", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T12:00:00Z"));

    const { volumeKg } = weeklyVolumeSeriesNow([
      { startedAt: "2026-06-10T10:00:00Z", items: [] },
      { startedAt: "not-a-date", endedAt: "2026-06-10T11:00:00Z", items: [] },
      { endedAt: "2026-06-10T11:00:00Z", items: [] },
    ]);

    expect(volumeKg).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  function done(startedAt: string, weightKg: number, reps: number) {
    return {
      startedAt,
      endedAt: startedAt,
      items: [{ type: "strength", sets: [{ weightKg, reps }] }],
    };
  }

  // ADR-0078: межі тижня — за годинником пристрою (тут пристрій у Києві).
  // Mon 2026-06-08 00:00 Kyiv (EEST, UTC+3) = 2026-06-07T21:00:00Z.
  it("anchors the Mon..Sun week to the device clock (Kyiv device)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T12:00:00Z")); // Wed of that week

    const { weekStartMs, volumeKg } = weeklyVolumeSeriesNow([
      done("2026-06-07T20:30:00Z", 100, 1), // Sun 23:30 Kyiv → previous week
      done("2026-06-07T21:30:00Z", 60, 5), // Mon 00:30 Kyiv → idx 0
      done("2026-06-10T10:00:00Z", 40, 10), // Wed 13:00 Kyiv → idx 2
    ]);

    expect(weekStartMs).toBe(Date.parse("2026-06-07T21:00:00Z"));
    expect(volumeKg).toEqual([300, 0, 400, 0, 0, 0, 0]);
  });

  // Графік не має малювати майбутні дні тижня нулями: лінія падала в 0 після
  // «сьогодні» і читалась як провал (скрин /fizruk/progress, 2026-11-17).
  it("повертає індекс сьогоднішнього дня в тижні пристрою", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T12:00:00Z")); // Ср
    expect(weeklyVolumeSeriesNow([]).todayIndex).toBe(2);

    vi.setSystemTime(new Date("2026-06-07T21:30:00Z")); // Пн 00:30 Київ
    expect(weeklyVolumeSeriesNow([]).todayIndex).toBe(0);

    vi.setSystemTime(new Date("2026-06-14T20:30:00Z")); // Нд 23:30 Київ
    expect(weeklyVolumeSeriesNow([]).todayIndex).toBe(6);
  });

  // DST week: Kyiv springs forward Sun 2026-03-29 03:00 EET → 04:00 EEST,
  // so the week Mon 2026-03-23 .. Sun 2026-03-29 is 167 hours long.
  it("buckets days correctly across the spring-forward DST week", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-26T12:00:00Z")); // Thu of DST week

    const { weekStartMs, volumeKg } = weeklyVolumeSeriesNow([
      done("2026-03-22T22:30:00Z", 60, 5), // Mon 00:30 Kyiv (EET) → idx 0
      done("2026-03-29T20:30:00Z", 100, 1), // Sun 23:30 Kyiv (EEST) → idx 6
      done("2026-03-29T21:30:00Z", 999, 1), // Mon 00:30 Kyiv next week → out
    ]);

    // Mon 2026-03-23 00:00 Kyiv (EET, UTC+2) = 2026-03-22T22:00:00Z.
    expect(weekStartMs).toBe(Date.parse("2026-03-22T22:00:00Z"));
    expect(volumeKg).toEqual([300, 0, 0, 0, 0, 0, 100]);
  });
});

describe("countCompletedInCurrentWeek", () => {
  beforeEach(() => {
    // ADR-0078: тиждень — за годинником пристрою; пристрій у Києві.
    setDeviceTz("Europe/Kyiv");
  });
  afterEach(() => {
    vi.useRealTimers();
    setDeviceTz(ORIGINAL_TZ);
  });

  it("uses the device week boundary (Kyiv device)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T12:00:00Z"));

    const mk = (startedAt: string) => ({
      startedAt,
      endedAt: startedAt,
      items: [],
    });
    expect(
      countCompletedInCurrentWeek([
        mk("2026-06-07T20:30:00Z"), // Sun 23:30 Kyiv → previous week
        mk("2026-06-07T21:30:00Z"), // Mon 00:30 Kyiv → this week
        mk("2026-06-12T10:00:00Z"), // Fri → this week
      ]),
    ).toBe(2);
  });

  it("skips workouts without endedAt or without any parsable timestamp", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T12:00:00Z"));
    expect(
      countCompletedInCurrentWeek([
        { startedAt: "2026-06-10T10:00:00Z", items: [] }, // no endedAt
        { startedAt: "x", endedAt: "not-a-date", items: [] }, // нічого не розібрати
      ]),
    ).toBe(0);
  });

  it("якір — endedAt, як у computeWeeklyTotals; startedAt лише запасний", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T12:00:00Z"));
    expect(
      countCompletedInCurrentWeek([
        {
          startedAt: "not-a-date",
          endedAt: "2026-06-10T10:00:00Z",
          items: [],
        },
      ]),
    ).toBe(1);
  });

  // Нд 23:30 → Пн 00:30 за годинником пристрою: сесію зараховує тиждень, у
  // якому вона ЗАВЕРШИЛАСЬ, і обидва лічильники кажуть те саме.
  it("сесія через північ неділі → понеділка: обидва лічильники в одному тижні", () => {
    vi.useFakeTimers();
    const workout = {
      startedAt: "2026-06-07T20:30:00Z", // Нд 23:30 Київ
      endedAt: "2026-06-07T21:30:00Z", // Пн 00:30 Київ
      items: [{ type: "strength", sets: [{ weightKg: 60, reps: 5 }] }],
    };
    const thisWeekNow = Date.parse("2026-06-10T12:00:00Z");
    const prevWeekNow = Date.parse("2026-06-07T21:00:00Z") - 3_600_000; // Нд 23:00

    expect(countCompletedInCurrentWeek([workout], thisWeekNow)).toBe(1);
    expect(weeklyVolumeSeriesNow([workout], thisWeekNow).volumeKg).toEqual([
      300, 0, 0, 0, 0, 0, 0,
    ]);
    expect(countCompletedInCurrentWeek([workout], prevWeekNow)).toBe(0);
    expect(
      weeklyVolumeSeriesNow([workout], prevWeekNow).volumeKg.reduce(
        (a, b) => a + b,
        0,
      ),
    ).toBe(0);
  });

  it("пристрій у Мексиці: Пн 00:30 локально — вже новий тиждень (не київський)", () => {
    setDeviceTz("America/Mexico_City"); // UTC-6
    const now = Date.parse("2026-07-23T18:00:00Z"); // Чт
    const mk = (endedAt: string) => ({ endedAt, items: [] });
    // Пн 2026-07-20 00:00 local = 06:00Z.
    expect(
      countCompletedInCurrentWeek(
        [
          mk("2026-07-20T06:30:00Z"), // Пн 00:30 local → цей тиждень
          mk("2026-07-20T05:30:00Z"), // Нд 23:30 local → минулий
        ],
        now,
      ),
    ).toBe(1);
    expect(weeklyVolumeSeriesNow([], now).weekStartMs).toBe(
      Date.parse("2026-07-20T06:00:00Z"),
    );
  });

  it("returns 0 for null/undefined input", () => {
    expect(countCompletedInCurrentWeek(null)).toBe(0);
    expect(countCompletedInCurrentWeek(undefined)).toBe(0);
  });
});

describe("formatCompactKg", () => {
  it("formats thousands", () => {
    expect(formatCompactKg(1500)).toMatch(/k/);
  });

  it("formats millions", () => {
    expect(formatCompactKg(2_500_000)).toBe("2.5M");
  });

  it("rounds sub-thousand values with no suffix", () => {
    expect(formatCompactKg(42.6)).toBe("43");
  });

  it("defaults null/undefined/NaN to 0", () => {
    expect(formatCompactKg(null)).toBe("0");
    expect(formatCompactKg(undefined)).toBe("0");
  });
});

describe("compareIsoDesc", () => {
  it("orders more recent ISO timestamps first", () => {
    expect(
      compareIsoDesc("2026-02-01T00:00:00Z", "2026-01-01T00:00:00Z"),
    ).toBeLessThan(0);
    expect(
      compareIsoDesc("2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"),
    ).toBeGreaterThan(0);
  });

  it("returns 0 when both timestamps are unparsable/missing", () => {
    expect(compareIsoDesc(null, undefined)).toBe(0);
    expect(compareIsoDesc("garbage", "")).toBe(0);
  });

  it("sinks an unparsable `a` below a valid `b`", () => {
    expect(compareIsoDesc("garbage", "2026-01-01T00:00:00Z")).toBe(1);
  });

  it("sinks an unparsable `b` below a valid `a`", () => {
    expect(compareIsoDesc("2026-01-01T00:00:00Z", "garbage")).toBe(-1);
  });
});

describe("completedWorkoutsCount", () => {
  it("counts ended workouts", () => {
    expect(completedWorkoutsCount([{ endedAt: "x" }, {}])).toBe(1);
  });

  it("returns 0 for null/undefined input", () => {
    expect(completedWorkoutsCount(null)).toBe(0);
    expect(completedWorkoutsCount(undefined)).toBe(0);
  });
});

describe("totalCompletedVolumeKg", () => {
  it("sums tonnage of completed", () => {
    const w = {
      endedAt: "2020-01-01",
      items: [{ type: "strength", sets: [{ weightKg: 10, reps: 5 }] }],
    };
    expect(totalCompletedVolumeKg([w])).toBe(50);
  });

  it("skips workouts without endedAt", () => {
    const w = {
      items: [{ type: "strength", sets: [{ weightKg: 10, reps: 5 }] }],
    };
    expect(totalCompletedVolumeKg([w])).toBe(0);
  });

  it("returns 0 for null/undefined input", () => {
    expect(totalCompletedVolumeKg(null)).toBe(0);
    expect(totalCompletedVolumeKg(undefined)).toBe(0);
  });
});

describe("getExercisePR", () => {
  const workouts = [
    {
      startedAt: "2026-01-10T10:00:00Z",
      items: [
        {
          exerciseId: "bench",
          type: "strength",
          sets: [
            { weightKg: 60, reps: 8 },
            { weightKg: 65, reps: 5 },
          ],
        },
      ],
    },
    {
      startedAt: "2026-01-17T10:00:00Z",
      items: [
        {
          exerciseId: "bench",
          type: "strength",
          sets: [{ weightKg: 70, reps: 4 }],
        },
      ],
    },
  ];

  it("returns the best 1RM set and its date", () => {
    const pr = getExercisePR(workouts, "bench");
    expect(pr.best1rm).toBeGreaterThan(0);
    expect(pr.bestSet).toBeDefined();
    expect(pr.date).toBe("2026-01-17T10:00:00Z");
  });

  it("returns zero best1rm for missing exercise", () => {
    const pr = getExercisePR(workouts, "squat");
    expect(pr.best1rm).toBe(0);
    expect(pr.bestSet).toBeNull();
    expect(pr.date).toBeNull();
  });

  it("returns null for empty workouts", () => {
    const pr = getExercisePR([], "bench");
    expect(pr.best1rm).toBe(0);
  });

  it("ignores unrelated item shapes and records null date when startedAt is missing", () => {
    const pr = getExercisePR(
      [
        {
          items: [
            {
              exerciseId: "bench",
              type: "distance",
              sets: [{ weightKg: 999, reps: 999 }],
            },
            {
              exerciseId: "squat",
              type: "strength",
              sets: [{ weightKg: 999, reps: 999 }],
            },
            { exerciseId: "bench", type: "strength" },
            {
              exerciseId: "bench",
              type: "strength",
              sets: [{ weightKg: 60, reps: 5 }],
            },
          ],
        },
      ],
      "bench",
    );

    expect(pr.bestSet).toEqual({ weightKg: 60, reps: 5 });
    expect(pr.date).toBeNull();
  });
});

describe("suggestNextSet", () => {
  it("returns null for empty or zero input", () => {
    expect(suggestNextSet(null)).toBeNull();
    expect(suggestNextSet({ weightKg: 0, reps: 8 })).toBeNull();
    expect(suggestNextSet({ weightKg: 60, reps: 0 })).toBeNull();
  });

  it("grows reps inside the range before touching the weight", () => {
    const s = suggestNextSet({ weightKg: 80, reps: 8 });
    expect(s).not.toBeNull();
    expect(s!.weightKg).toBe(80);
    expect(s!.reps).toBe(9);
    expect(s!.altWeightKg).toBe(82.5);
    expect(s!.altReps).toBe(8);
  });

  it("adds weight and returns to the bottom of the range at the ceiling", () => {
    const s = suggestNextSet({ weightKg: 40, reps: 12 });
    expect(s).not.toBeNull();
    expect(s!.weightKg).toBe(42.5);
    expect(s!.reps).toBe(8);
    expect(s!.altWeightKg).toBeUndefined();
  });

  it("reads the target range from the catalog entry", () => {
    const barbell = { equipment: ["barbell"], primaryGroup: "chest" };
    const curl = { equipment: ["dumbbell"], primaryGroup: "biceps" };

    expect(targetRepRange(barbell)).toEqual({ min: 5, max: 8 });
    expect(targetRepRange(curl)).toEqual({ min: 10, max: 15 });
    expect(targetRepRange(null)).toEqual({ min: 8, max: 12 });

    const s = suggestNextSet({ weightKg: 100, reps: 8 }, { exercise: barbell });
    expect(s!.weightKg).toBe(102.5);
    expect(s!.reps).toBe(5);
  });

  it("uses a 5 kg step for barbell lower-body work", () => {
    expect(
      weightStepKg({ equipment: ["barbell"], primaryGroup: "quadriceps" }),
    ).toBe(5);
    expect(
      weightStepKg({ equipment: ["barbell"], primaryGroup: "chest" }),
    ).toBe(2.5);
    const s = suggestNextSet(
      { weightKg: 100, reps: 8 },
      { exercise: { equipment: ["barbell"], primaryGroup: "quadriceps" } },
    );
    expect(s!.weightKg).toBe(105);
  });

  it("never raises the weight in return mode", () => {
    const s = suggestNextSet(
      { weightKg: 100, reps: 12 },
      { aging: { returnMode: true, returnReason: "layoff", reductionPct: 10 } },
    );
    expect(s!.weightKg).toBe(90);
    expect(s!.reps).toBe(8);
    expect(s!.softMode).toBe(true);
    expect(s!.returnReason).toBe("layoff");
  });

  it("holds the weight when return mode has not reduced the anchor yet", () => {
    const s = suggestNextSet(
      { weightKg: 62.5, reps: 12 },
      { aging: { returnMode: true, returnReason: "injury", reductionPct: 0 } },
    );
    expect(s!.weightKg).toBe(62.5);
    expect(s!.softMode).toBe(true);
  });
});

// Сценарій зі спеки: три сесії за програмою підряд. Перевіряємо не «функція
// щось повернула», а що між сесіями вага рухається в очікуваний бік.
describe("suggestNextSet — три сесії за програмою", () => {
  const press = { equipment: ["dumbbell", "bench"], primaryGroup: "chest" };

  it("reps grow, then weight steps up, then a layoff pulls it back", () => {
    const first = suggestNextSet(
      { weightKg: 30, reps: 8 },
      { exercise: press },
    );
    expect(first).toMatchObject({ weightKg: 30, reps: 9, softMode: false });

    const second = suggestNextSet(
      { weightKg: 30, reps: 12 },
      { exercise: press },
    );
    expect(second).toMatchObject({ weightKg: 32.5, reps: 8 });

    const aging = computeOneRmAging({
      // Epley не рахує понад 10 повторень (E1RM_REP_CAP), тож пік беремо
      // з підходу, який у цю межу вкладається.
      peak1rm: epley1rm(32.5, 8),
      lastSessionAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    });
    expect(aging.returnMode).toBe(true);

    const third = suggestNextSet(
      { weightKg: 32.5, reps: 12 },
      { exercise: press, aging },
    );
    expect(third!.softMode).toBe(true);
    expect(third!.returnReason).toBe("layoff");
    expect(third!.weightKg).toBeLessThan(second!.weightKg);
  });
});

describe("classifyReadiness", () => {
  it("нема відповіді — нейтрально", () => {
    expect(classifyReadiness(null)).toBe("neutral");
    expect(classifyReadiness(undefined)).toBe("neutral");
    expect(classifyReadiness({})).toBe("neutral");
  });

  it("будь-яка шкала ≤2 робить готовність низькою", () => {
    expect(classifyReadiness({ sleep: 2, soreness: 5 })).toBe("low");
    expect(classifyReadiness({ sleep: 5, soreness: 1 })).toBe("low");
    expect(classifyReadiness({ sleep: 1 })).toBe("low");
  });

  it("високою — лише коли ОБИДВІ ≥4", () => {
    expect(classifyReadiness({ sleep: 4, soreness: 4 })).toBe("high");
    expect(classifyReadiness({ sleep: 5, soreness: 3 })).toBe("neutral");
    // Недомовка не підвищує навантаження: однієї доброї шкали замало.
    expect(classifyReadiness({ sleep: 5 })).toBe("neutral");
  });

  it("сміття поза шкалою ігнорується, а не ламає класифікацію", () => {
    expect(classifyReadiness({ sleep: 0, soreness: 9 })).toBe("neutral");
    expect(classifyReadiness({ sleep: Number.NaN, soreness: 1 })).toBe("low");
  });
});

describe("suggestNextSet + готовність", () => {
  const press = { equipment: ["dumbbell"], primaryGroup: "chest" };

  it("нейтральна чи відсутня готовність лишає результат ТИМ САМИМ", () => {
    // Найдорожча регресія цієї фічі — зламати наявну підказку тим, хто на
    // питання не відповідав. Тому порівняння повне, а не за полями.
    const base = suggestNextSet({ weightKg: 80, reps: 8 });
    expect(suggestNextSet({ weightKg: 80, reps: 8 }, {})).toEqual(base);
    expect(
      suggestNextSet({ weightKg: 80, reps: 8 }, { readiness: null }),
    ).toEqual(base);
    expect(
      suggestNextSet({ weightKg: 80, reps: 8 }, { readiness: { sleep: 3 } }),
    ).toEqual(base);
    expect(base!.secondOption).toBeUndefined();
    expect(base!.easedWeightKg).toBeUndefined();
  });

  it("низька готовність додає полегшений варіант, не чіпаючи планового", () => {
    const plain = suggestNextSet({ weightKg: 80, reps: 8 });
    const eased = suggestNextSet(
      { weightKg: 80, reps: 8 },
      { readiness: { sleep: 1, soreness: 4 } },
    );
    expect(eased!.weightKg).toBe(plain!.weightKg);
    expect(eased!.reps).toBe(plain!.reps);
    expect(eased!.secondOption).toBe("easier");
    expect(eased!.easedWeightKg).toBe(77.5);
    expect(eased!.easedReps).toBe(8);
  });

  it("полегшений варіант НІКОЛИ не важчий за плановий", () => {
    const cases: Array<[number, number]> = [
      [80, 8],
      [40, 12],
      [2.5, 8],
      [5, 12],
    ];
    for (const [weightKg, reps] of cases) {
      const s = suggestNextSet(
        { weightKg, reps },
        { readiness: { sleep: 1, soreness: 1 } },
      );
      expect(s!.easedWeightKg!).toBeLessThanOrEqual(s!.weightKg);
      // І не провалюється в нуль чи мінус на легких вправах.
      expect(s!.easedWeightKg!).toBeGreaterThan(0);
    }
  });

  it("висока готовність відкриває вже пораховане «важче»", () => {
    const s = suggestNextSet(
      { weightKg: 80, reps: 8 },
      { readiness: { sleep: 5, soreness: 4 } },
    );
    expect(s!.secondOption).toBe("harder");
    expect(s!.altWeightKg).toBe(82.5);
    expect(s!.easedWeightKg).toBeUndefined();
  });

  it("на стелі діапазону «важче» не пропонується — план і так росте", () => {
    const s = suggestNextSet(
      { weightKg: 40, reps: 12 },
      { readiness: { sleep: 5, soreness: 5 } },
    );
    expect(s!.weightKg).toBe(42.5);
    expect(s!.secondOption).toBeUndefined();
  });

  it("режим повернення НЕ пропонує більше навіть на добрій готовності", () => {
    const aging = computeOneRmAging({
      peak1rm: epley1rm(32.5, 8),
      lastSessionAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    });
    expect(aging.returnMode).toBe(true);
    const s = suggestNextSet(
      { weightKg: 32.5, reps: 12 },
      { exercise: press, aging, readiness: { sleep: 5, soreness: 5 } },
    );
    // Сенс режиму саме в тому, щоб не піднімати вагу; добре самопочуття
    // після паузи не є доказом, що тканина відновилась.
    expect(s!.softMode).toBe(true);
    expect(s!.secondOption).toBeUndefined();
  });

  it("режим повернення + низька готовність дає ще легший варіант", () => {
    const aging = computeOneRmAging({
      peak1rm: epley1rm(32.5, 8),
      lastSessionAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    });
    const s = suggestNextSet(
      { weightKg: 32.5, reps: 12 },
      { exercise: press, aging, readiness: { sleep: 1, soreness: 2 } },
    );
    expect(s!.secondOption).toBe("easier");
    expect(s!.easedWeightKg!).toBeLessThan(s!.weightKg);
  });
});

describe("countConsecutiveEasings", () => {
  const wk = (
    startedAt: string,
    chosenVariant: string | undefined,
    opts: { ended?: boolean; withExercise?: boolean } = {},
  ) => ({
    startedAt,
    endedAt: opts.ended === false ? null : `${startedAt}`,
    items:
      opts.withExercise === false
        ? [{ exerciseId: "other" }]
        : [
            {
              exerciseId: "squat",
              ...(chosenVariant ? { chosenVariant } : {}),
            },
          ],
  });

  it("рахує від найсвіжішого назад, поки йдуть полегшення", () => {
    const workouts = [
      wk("2026-09-01T10:00:00.000Z", "easier"),
      wk("2026-08-30T10:00:00.000Z", "easier"),
      wk("2026-08-28T10:00:00.000Z", "easier"),
      wk("2026-08-26T10:00:00.000Z", "planned"),
    ];
    expect(countConsecutiveEasings(workouts, "squat")).toBe(3);
    expect(countConsecutiveEasings(workouts, "squat")).toBeGreaterThanOrEqual(
      EASING_STREAK_THRESHOLD,
    );
  });

  it("порядок у масиві ролі не грає — сортує сам", () => {
    const workouts = [
      wk("2026-08-28T10:00:00.000Z", "easier"),
      wk("2026-09-01T10:00:00.000Z", "planned"),
      wk("2026-08-30T10:00:00.000Z", "easier"),
    ];
    // Найсвіжіше — planned, тож стрічки немає взагалі.
    expect(countConsecutiveEasings(workouts, "squat")).toBe(0);
  });

  it("planned і harder скидають, відсутнє поле читається як planned", () => {
    expect(
      countConsecutiveEasings(
        [
          wk("2026-09-01T10:00:00.000Z", "easier"),
          wk("2026-08-30T10:00:00.000Z", "harder"),
          wk("2026-08-28T10:00:00.000Z", "easier"),
        ],
        "squat",
      ),
    ).toBe(1);
    expect(
      countConsecutiveEasings(
        [
          wk("2026-09-01T10:00:00.000Z", "easier"),
          wk("2026-08-30T10:00:00.000Z", undefined),
        ],
        "squat",
      ),
    ).toBe(1);
  });

  it("пропуск вправи не скидає стрічку і не додає до неї", () => {
    const workouts = [
      wk("2026-09-01T10:00:00.000Z", "easier"),
      wk("2026-08-30T10:00:00.000Z", undefined, { withExercise: false }),
      wk("2026-08-28T10:00:00.000Z", "easier"),
    ];
    // Рахуються появи вправи, а не календар: тиждень без присідань стрічку
    // не обнуляє.
    expect(countConsecutiveEasings(workouts, "squat")).toBe(2);
  });

  it("незавершене тренування не рахується взагалі", () => {
    const workouts = [
      wk("2026-09-02T10:00:00.000Z", "planned", { ended: false }),
      wk("2026-09-01T10:00:00.000Z", "easier"),
      wk("2026-08-30T10:00:00.000Z", "easier"),
    ];
    // Незавершене не скидає стрічку — інакше відкрите тренування ховало б
    // сигнал, який уже назбирався.
    expect(countConsecutiveEasings(workouts, "squat")).toBe(2);
  });

  it("порожні входи дають нуль, а не виняток", () => {
    expect(countConsecutiveEasings(null, "squat")).toBe(0);
    expect(countConsecutiveEasings([], "squat")).toBe(0);
    expect(
      countConsecutiveEasings([wk("2026-09-01T10:00:00.000Z", "easier")], ""),
    ).toBe(0);
  });
});

/**
 * Регресія на аудит `unification-modules.md` §1.4 (перезамір 2026-09-15).
 *
 * Пʼять місць рахували тоннаж по вправі власним циклом, і ТРИ з них
 * загубили фільтр `type === "strength"`: чатова аналітика (там фільтр був
 * по назві й мʼязу, тип не перевірявся зовсім) і обидва мобільні дашборди.
 *
 * Тест фіксує саме те, що губилось: вправа типу `distance`/`time` може
 * нести `sets` — поле необовʼязкове, але НЕ звужене за `type`, — і копія
 * без фільтра тихо додавала їх до тоннажу.
 */
describe("itemTonnageKg — канон тоннажу по вправі", () => {
  it("рахує силову вправу як добуток ваги на повторення", () => {
    expect(
      itemTonnageKg({
        type: "strength",
        sets: [
          { weightKg: 80, reps: 5 },
          { weightKg: 60, reps: 10 },
        ],
      }),
    ).toBe(80 * 5 + 60 * 10);
  });

  it("віддає 0 для не-силової вправи, навіть якщо в неї є підходи", () => {
    for (const type of ["distance", "time"] as const) {
      expect(itemTonnageKg({ type, sets: [{ weightKg: 80, reps: 5 }] })).toBe(
        0,
      );
    }
  });

  it("коерсить рядкові числа з бази і не дає NaN", () => {
    expect(
      itemTonnageKg({
        type: "strength",
        sets: [
          {
            weightKg: "80" as unknown as number,
            reps: "5" as unknown as number,
          },
          { weightKg: null as unknown as number, reps: 5 },
        ],
      }),
    ).toBe(400);
  });

  it("тоннаж тренування = сума по вправах", () => {
    const w = {
      items: [
        { type: "strength" as const, sets: [{ weightKg: 100, reps: 3 }] },
        { type: "distance" as const, sets: [{ weightKg: 999, reps: 999 }] },
        { type: "strength" as const, sets: [{ weightKg: 50, reps: 4 }] },
      ],
    };
    expect(workoutTonnageKg(w)).toBe(300 + 200);
    expect(workoutTonnageKg(w)).toBe(
      w.items.reduce((s, it) => s + itemTonnageKg(it), 0),
    );
  });
});

describe("progressionTopSet", () => {
  it("бере найбільшу вагу, а при рівній вазі більше повторів, без кепу Еплі", () => {
    expect(
      progressionTopSet([
        { weightKg: 60, reps: 10 },
        { weightKg: 60, reps: 12 },
        { weightKg: 50, reps: 15 },
      ]),
    ).toEqual({ weightKg: 60, reps: 12 });
  });

  it("порожні й нульові підходи ігнорує", () => {
    expect(
      progressionTopSet([{ weightKg: 0, reps: 5 }, { weightKg: 40 }]),
    ).toBeNull();
    expect(progressionTopSet(null)).toBeNull();
  });
});

describe("suggestNextSet: округлення зниження в режимі повернення", () => {
  const soft = (reductionPct: number) => ({
    returnMode: true,
    returnReason: "layoff",
    reductionPct,
  });

  it("1 кг −10% не стає 0: підлога min(вага, крок)", () => {
    const s = suggestNextSet({ weightKg: 1, reps: 12 }, { aging: soft(10) });
    expect(s?.weightKg).toBe(1);
  });

  it("40 кг −10% з кроком 5 знижується до 35 (вниз до кроку)", () => {
    const s = suggestNextSet(
      { weightKg: 40, reps: 8 },
      {
        exercise: { primaryGroup: "quadriceps", equipment: ["barbell"] },
        aging: soft(10),
      },
    );
    expect(s?.weightKg).toBe(35);
  });

  it("мале зниження (< половини кроку) вагу не чіпає: 20 кг −4% і 60 кг −1% з кроком 5", () => {
    const ex = { primaryGroup: "quadriceps", equipment: ["barbell"] };
    expect(
      suggestNextSet(
        { weightKg: 20, reps: 8 },
        { exercise: ex, aging: soft(4) },
      )?.weightKg,
    ).toBe(20);
    expect(
      suggestNextSet(
        { weightKg: 60, reps: 8 },
        { exercise: ex, aging: soft(1) },
      )?.weightKg,
    ).toBe(60);
  });

  it("округлення вниз до кроку: 60 кг −10% з кроком 2.5 → 52.5; ніколи не важче за минулу", () => {
    const s = suggestNextSet({ weightKg: 60, reps: 8 }, { aging: soft(10) });
    expect(s?.weightKg).toBe(52.5);
    const tiny = suggestNextSet({ weightKg: 2, reps: 8 }, { aging: soft(40) });
    expect(tiny?.weightKg).toBe(2);
  });
});

describe("suggestNextSet: межа 1ПМ у режимі повернення", () => {
  const options = {
    targetReps: { min: 6, max: 8 },
    aging: {
      returnMode: true,
      returnReason: "injury",
      reductionPct: 0,
      weightStepAllowed: true,
    },
  };

  it.each([
    { reference1rm: 92.9, weightKg: 75, easedWeightKg: 72.5 },
    { reference1rm: 93, weightKg: 77.5, easedWeightKg: 75 },
  ])(
    "крок зі стелі й варіант полегшення за орієнтира $reference1rm кг",
    ({ reference1rm, weightKg, easedWeightKg }) => {
      const suggestion = suggestNextSet(
        { weightKg: 75, reps: 8 },
        {
          ...options,
          aging: { ...options.aging, reference1rm },
          readiness: { sleep: 2, soreness: 4 },
        },
      );
      expect(suggestion).toMatchObject({
        weightKg,
        reps: 6,
        softMode: true,
        returnReason: "injury",
        secondOption: "easier",
        easedWeightKg,
        easedReps: 6,
      });
    },
  );

  it("тримає попередні повтори, коли ще один повтор перевищить орієнтир", () => {
    expect(
      suggestNextSet(
        { weightKg: 75, reps: 7 },
        { ...options, aging: { ...options.aging, reference1rm: 94.9 } },
      ),
    ).toMatchObject({ weightKg: 75, reps: 7, softMode: true });
  });
});
