// Status: Active.
import { afterEach, describe, it, expect } from "vitest";
import {
  loadPointsForItem,
  computeWellbeingMultiplier,
  computeWellbeingSignal,
  computeRecoveryBy,
  isFullyRecovered,
  overallRecoveryLabel,
  WELLBEING_FRESH_WINDOW_HOURS,
} from "./recoveryCompute";

/**
 * Фікстури журналу самопочуття мають фіксовані дати, тож із появою вікна
 * свіжості (E-3) кожен виклик мусить передавати «зараз» поруч із ними —
 * інакше запис із 2026-01-01 просто випадає з вікна і множник = 1.0.
 */
const WB_NOW = Date.parse("2026-01-01T12:00:00Z");

describe("fizruk/recoveryCompute", () => {
  it("порожній ідентифікатор мʼяза зі старого запису не отримує навантаження", () => {
    const now = Date.parse("2026-01-10T12:00:00Z");
    const work = [
      {
        startedAt: new Date(now).toISOString(),
        items: [
          {
            type: "strength",
            sets: [{ weightKg: 20, reps: 10 }],
            musclesPrimary: ["", "biceps"],
          } as never,
        ],
      },
    ];
    const by = computeRecoveryBy(work, { biceps: "Біцепс" }, now);
    expect(by["biceps"]).toMatchObject({ lastAt: now, status: "red" });
    expect(by[""]?.lastAt ?? null).toBeNull();
    expect(by[""]?.load14d ?? 0).toBe(0);
  });
  it("loadPointsForItem supports strength/time/distance", () => {
    expect(
      loadPointsForItem({
        type: "strength",
        sets: [{ weightKg: 100, reps: 10 }],
      }),
    ).toBeGreaterThan(0);
    expect(loadPointsForItem({ type: "time", durationSec: 240 })).toBeCloseTo(
      1,
    );
    expect(
      loadPointsForItem({
        type: "distance",
        distanceM: 5000,
        durationSec: 1800,
      }),
    ).toBeCloseTo(5 + 1);
  });

  it("computeWellbeingMultiplier clamps range", () => {
    const bad = computeWellbeingMultiplier(
      [{ at: "2026-01-01T08:00:00Z", sleepHours: 4, energyLevel: 1 }],
      WB_NOW,
    );
    expect(bad).toBeLessThanOrEqual(1.4);
    expect(bad).toBeGreaterThanOrEqual(0.7);
  });

  it("computeRecoveryBy marks recent muscle as red", () => {
    const nowMs = Date.parse("2026-01-10T12:00:00Z");
    const workouts = [
      {
        startedAt: "2026-01-10T10:00:00Z",
        items: [
          {
            type: "strength",
            sets: [{ weightKg: 60, reps: 10 }],
            musclesPrimary: ["chest"],
          },
        ],
      },
    ];
    const by = computeRecoveryBy(
      workouts as never,
      { chest: "Груди" },
      nowMs,
      [],
    );
    expect(by["chest"]!.status).toBe("red");
    expect(isFullyRecovered(by["chest"])).toBe(false);
  });

  it("daysSince counts Kyiv calendar days, not elapsed 24h windows", () => {
    // Workout 23:30 Kyiv on the 14th; evaluated 09:00 Kyiv on the 15th.
    // Only 9.5h elapsed, but it must read as "1 день тому".
    const nowMs = Date.UTC(2026, 0, 15, 7, 0); // Kyiv 09:00
    const workouts = [
      {
        startedAt: new Date(Date.UTC(2026, 0, 14, 21, 30)).toISOString(),
        items: [
          {
            type: "strength",
            sets: [{ weightKg: 60, reps: 10 }],
            musclesPrimary: ["chest"],
          },
        ],
      },
    ];
    const by = computeRecoveryBy(
      workouts as never,
      { chest: "Груди" },
      nowMs,
      [],
    );
    expect(by["chest"]!.daysSince).toBe(1);
  });

  it("daysSince is 0 within the same Kyiv day", () => {
    const nowMs = Date.UTC(2026, 0, 15, 20, 0); // Kyiv 22:00
    const workouts = [
      {
        startedAt: new Date(Date.UTC(2026, 0, 15, 5, 0)).toISOString(), // Kyiv 07:00
        items: [
          {
            type: "strength",
            sets: [{ weightKg: 60, reps: 10 }],
            musclesPrimary: ["chest"],
          },
        ],
      },
    ];
    const by = computeRecoveryBy(
      workouts as never,
      { chest: "Груди" },
      nowMs,
      [],
    );
    expect(by["chest"]!.daysSince).toBe(0);
  });

  it("load14d includes workouts 8-14 days old that load7d excludes", () => {
    const nowMs = Date.parse("2026-01-15T12:00:00Z");
    // 10 days before `now` — inside the 14-day window, outside the 7-day one.
    const workouts = [
      {
        startedAt: "2026-01-05T10:00:00Z",
        items: [
          {
            type: "strength",
            sets: [{ weightKg: 60, reps: 10 }],
            musclesPrimary: ["chest"],
          },
        ],
      },
    ];
    const by = computeRecoveryBy(
      workouts as never,
      { chest: "Груди" },
      nowMs,
      [],
    );
    expect(by["chest"]!.load7d).toBe(0);
    expect(by["chest"]!.load14d).toBeGreaterThan(0);
  });

  it("load14d excludes workouts older than 14 days", () => {
    const nowMs = Date.parse("2026-01-15T12:00:00Z");
    // 20 days before `now` — outside both the 7- and 14-day windows.
    const workouts = [
      {
        startedAt: "2025-12-26T10:00:00Z",
        items: [
          {
            type: "strength",
            sets: [{ weightKg: 60, reps: 10 }],
            musclesPrimary: ["chest"],
          },
        ],
      },
    ];
    const by = computeRecoveryBy(
      workouts as never,
      { chest: "Груди" },
      nowMs,
      [],
    );
    expect(by["chest"]!.load7d).toBe(0);
    expect(by["chest"]!.load14d).toBe(0);
  });

  it.each([
    { days: 7, extraMs: 0, load7d: 1, load14d: 1 },
    { days: 7, extraMs: 1, load7d: 0, load14d: 1 },
    { days: 14, extraMs: 0, load7d: 0, load14d: 1 },
    { days: 14, extraMs: 1, load7d: 0, load14d: 0 },
  ])(
    "враховує старий запис без назви м’яза на межі $days діб + $extraMs мс",
    ({ days, extraMs, load7d, load14d }) => {
      const now = Date.parse("2026-01-15T12:00:00Z");
      const at = now - days * 86_400_000 - extraMs;
      const workouts = [
        {
          startedAt: new Date(at).toISOString(),
          items: [
            {
              id: "item-1",
              exerciseId: "legacy-time-exercise",
              nameUk: "Вправа на час",
              primaryGroup: "back",
              type: "time" as const,
              durationSec: 240,
              musclesPrimary: ["legacy-muscle"],
              musclesSecondary: [],
            },
          ],
        },
      ];

      expect(
        computeRecoveryBy(workouts, {}, now)["legacy-muscle"],
      ).toMatchObject({
        label: "legacy-muscle",
        lastAt: at,
        load7d,
        load14d,
      });
    },
  );

  it("counts no load for a workout dated in the future", () => {
    const nowMs = Date.parse("2026-01-15T12:00:00Z");
    // 3 дні ПОПЕРЕДУ. Без нижньої межі `nowMs - t <= WEEK` істинне і для
    // відʼємної різниці, тож заплановане тренування читалось би як уже
    // виконане навантаження — і в hero група зʼявилась би як тренована.
    const workouts = [
      {
        startedAt: "2026-01-18T10:00:00Z",
        items: [
          {
            type: "strength",
            sets: [{ weightKg: 60, reps: 10 }],
            musclesPrimary: ["chest"],
          },
        ],
      },
    ];
    const by = computeRecoveryBy(
      workouts as never,
      { chest: "Груди" },
      nowMs,
      [],
    );
    expect(by["chest"]!.load7d).toBe(0);
    expect(by["chest"]!.load14d).toBe(0);
  });

  it("loadPointsForItem handles empty and degenerate sets", () => {
    expect(loadPointsForItem(null)).toBe(0);
    expect(loadPointsForItem(undefined)).toBe(0);
    expect(loadPointsForItem({ type: "strength" })).toBe(0);
    expect(loadPointsForItem({ type: "strength", sets: [] })).toBe(0);
    // Zero-load set contributes no tonnage and is not counted as a set.
    expect(
      loadPointsForItem({ type: "strength", sets: [{ weightKg: 0, reps: 0 }] }),
    ).toBe(0);
    // Рядок лише з вагою (посів старту програми) — не підхід: 0 навантаження.
    expect(
      loadPointsForItem({
        type: "strength",
        sets: [{ weightKg: 60, reps: 0 }],
      }),
    ).toBe(0);
    // Утримання з вагою й часом на вправі (Strong) лишається підходом.
    expect(
      loadPointsForItem({
        type: "strength",
        durationSec: 60,
        sets: [{ weightKg: 20, reps: 0 }],
      }),
    ).toBeCloseTo(0.15);
    // Bodyweight set (reps only) still counts as a set.
    expect(
      loadPointsForItem({
        type: "strength",
        sets: [{ weightKg: 0, reps: 12 }],
      }),
    ).toBeCloseTo(0.15);
    // Non-finite inputs coerce to 0 instead of propagating NaN.
    expect(
      loadPointsForItem({
        type: "strength",
        sets: [{ weightKg: Number.NaN, reps: 10 }],
      }),
    ).toBeCloseTo(0.15);
  });

  it("loadPointsForItem returns 0 for an unrecognized item type", () => {
    expect(loadPointsForItem({ type: "meditation" } as never)).toBe(0);
  });

  describe("computeWellbeingMultiplier", () => {
    it("returns 1.0 when there is no daily log data", () => {
      expect(computeWellbeingMultiplier([])).toBe(1.0);
      expect(computeWellbeingMultiplier()).toBe(1.0);
    });

    it("ignores entries with neither sleep nor energy data", () => {
      expect(computeWellbeingMultiplier([{ at: "2026-01-01" }], WB_NOW)).toBe(
        1.0,
      );
    });

    it("picks the most recent entry with sleep data (sorted desc by `at`)", () => {
      const m = computeWellbeingMultiplier(
        [
          { at: "2026-01-04T08:00:00Z", sleepHours: 4 }, // older, poor sleep
          { at: "2026-01-05T08:00:00Z", sleepHours: 9 }, // newest, great sleep
        ],
        Date.parse("2026-01-05T12:00:00Z"),
      );
      // newest entry (9h, >=8) applies -0.1, no energy data -> 0.9
      expect(m).toBeCloseTo(0.9);
    });

    it.each([
      [4, 1.3], // <5 -> +0.3
      [5, 1.2], // 5..<6 -> +0.2
      [6, 1.1], // 6..<7 -> +0.1
      [7, 1.0], // 7..<8 -> no change
      [8, 0.9], // >=8 -> -0.1
    ])("sleepHours=%s yields multiplier %s", (sleepHours, expected) => {
      expect(
        computeWellbeingMultiplier(
          [{ at: "2026-01-01T08:00:00Z", sleepHours }],
          WB_NOW,
        ),
      ).toBeCloseTo(expected);
    });

    it.each([
      [1, 1.3], // <=1 -> +0.3
      [2, 1.2], // <=2 -> +0.2
      [2.5, 1.15], // <=2.5 -> +0.15
      [3, 1.0], // between 2.5 and 4 -> no change
      [4, 0.9], // >=4 -> -0.1
      [4.5, 0.85], // >=4.5 -> -0.15
    ])("energyLevel=%s yields multiplier %s", (energyLevel, expected) => {
      expect(
        computeWellbeingMultiplier(
          [{ at: "2026-01-01T08:00:00Z", energyLevel }],
          WB_NOW,
        ),
      ).toBeCloseTo(expected);
    });

    it("combines sleep and energy penalties, clamped to [0.7, 1.4]", () => {
      const m = computeWellbeingMultiplier(
        [{ at: "2026-01-01T08:00:00Z", sleepHours: 3, energyLevel: 1 }],
        WB_NOW,
      );
      // +0.3 (sleep) + 0.3 (energy) = 1.6, clamped to 1.4
      expect(m).toBe(1.4);
    });
  });
  describe("вікно свіжості самопочуття (E-3)", () => {
    const HOUR = 60 * 60 * 1000;
    const now = Date.parse("2026-03-10T12:00:00Z");
    const at = (hoursAgo: number) =>
      new Date(now - hoursAgo * HOUR).toISOString();

    it("запис поза вікном не прискорює відновлення", () => {
      const entries = [{ at: at(24 * 30), sleepHours: 9 }];
      // Місячної давності «чудовий сон» раніше НАЗАВЖДИ давав 0.9 —
      // саме це і був розрив E-3.
      expect(computeWellbeingMultiplier(entries, now)).toBe(1.0);
      const signal = computeWellbeingSignal(entries, now);
      expect(signal.usedSleep).toBe(false);
      expect(signal.stale).toBe(true);
      expect(signal.sleepAgeHours).toBeCloseTo(720, 0);
    });

    it("запис усередині вікна діє як раніше", () => {
      const entries = [{ at: at(12), sleepHours: 9 }];
      expect(computeWellbeingMultiplier(entries, now)).toBeCloseTo(0.9);
      const signal = computeWellbeingSignal(entries, now);
      expect(signal.usedSleep).toBe(true);
      expect(signal.stale).toBe(false);
    });

    it("рівно на межі вікна запис ще діє", () => {
      const entries = [{ at: at(WELLBEING_FRESH_WINDOW_HOURS), sleepHours: 4 }];
      expect(computeWellbeingMultiplier(entries, now)).toBeCloseTo(1.3);
    });

    it("сон і енергія старіють НЕЗАЛЕЖНО", () => {
      const signal = computeWellbeingSignal(
        [
          { at: at(24 * 10), sleepHours: 4 }, // поза вікном
          { at: at(6), energyLevel: 1 }, // у вікні
        ],
        now,
      );
      expect(signal.usedSleep).toBe(false);
      expect(signal.usedEnergy).toBe(true);
      // Лише енергія: 1.0 + 0.3.
      expect(signal.multiplier).toBeCloseTo(1.3);
      // Один із двох входів живий — це не «журнал застарів».
      expect(signal.stale).toBe(false);
    });

    it("запис без придатної дати множник не рухає", () => {
      const signal = computeWellbeingSignal(
        [{ at: "не-дата", sleepHours: 4 }],
        now,
      );
      expect(signal.multiplier).toBe(1.0);
      expect(signal.sleepAgeHours).toBeNull();
      expect(signal.stale).toBe(true);
    });

    it("порожній журнал — це не «застарів»", () => {
      expect(computeWellbeingSignal([], now).stale).toBe(false);
    });

    it("computeRecoveryBy передає своє `now` у вікно свіжості", () => {
      const workouts = [
        {
          startedAt: new Date(now - 2 * 24 * HOUR).toISOString(),
          items: [
            {
              type: "strength" as const,
              sets: [{ weightKg: 100, reps: 10 }],
              musclesPrimary: ["chest"],
            },
          ],
        },
      ];
      const fresh = computeRecoveryBy(workouts as never, {}, now, [
        { at: at(12), sleepHours: 9 },
      ]);
      const stale = computeRecoveryBy(workouts as never, {}, now, [
        { at: at(24 * 30), sleepHours: 9 },
      ]);
      // Свіжий «чудовий сон» знижує втому; протухлий — уже ні.
      expect(fresh["chest"]!.fatigue).toBeLessThan(stale["chest"]!.fatigue);
    });
  });
});

describe("loadPointsForItem — підходи на час і дистанцію (спека типу виміру)", () => {
  it("сума зарахованих підходів дає те саме, що сума на вправі", () => {
    const fromSets = loadPointsForItem({
      type: "time",
      measure: "time",
      durationSec: 0,
      sets: [
        { weightKg: 0, reps: 0, durationSec: 60 },
        { weightKg: 0, reps: 0, durationSec: 60 },
        { weightKg: 0, reps: 0, durationSec: 0 },
      ],
    });
    expect(fromSets).toBeCloseTo(
      loadPointsForItem({ type: "time", durationSec: 120 }),
    );
    const run = loadPointsForItem({
      type: "distance",
      measure: "distance_time",
      sets: [
        { weightKg: 0, reps: 0, distanceM: 1000, durationSec: 300 },
        { weightKg: 0, reps: 0, distanceM: 1000, durationSec: 300 },
      ],
    });
    expect(run).toBeCloseTo(
      loadPointsForItem({
        type: "distance",
        distanceM: 2000,
        durationSec: 600,
      }),
    );
  });

  it("лише повтори — силова гілка (вага 0, підходи рахуються)", () => {
    expect(
      loadPointsForItem({
        type: "strength",
        measure: "reps",
        sets: [{ weightKg: 0, reps: 15 }],
      }),
    ).toBeCloseTo(0.15);
  });
});

describe("computeRecoveryBy — що НЕ є навантаженням", () => {
  const now = Date.parse("2026-11-25T10:00:00Z");
  const DAYMS = 24 * 60 * 60 * 1000;
  const musclesUk = { chest: "Груди" };
  const item = (sets: Array<Record<string, unknown>>) =>
    ({
      type: "strength",
      musclesPrimary: ["chest"],
      sets,
    }) as never;

  it("усі рядки done:false — мʼяз зелений, lastAt не ставиться", () => {
    const by = computeRecoveryBy(
      [
        {
          startedAt: new Date(now - 3600_000).toISOString(),
          items: [item([{ weightKg: 60, reps: 8, done: false }])],
        },
      ],
      musclesUk,
      now,
    );
    expect(by["chest"]?.status).toBe("green");
    expect(by["chest"]?.lastAt).toBeNull();
    expect(by["chest"]?.fatigue).toBe(0);
  });

  it("тренування з майбутньою датою не фарбує мʼяз", () => {
    const by = computeRecoveryBy(
      [
        {
          startedAt: new Date(now + 2 * DAYMS).toISOString(),
          items: [item([{ weightKg: 60, reps: 8 }])],
        },
      ],
      musclesUk,
      now,
    );
    expect(by["chest"]?.status).toBe("green");
    expect(by["chest"]?.lastAt).toBeNull();
  });

  it("planned:true (plan_workout) не навантаження навіть у минулому", () => {
    const by = computeRecoveryBy(
      [
        {
          planned: true,
          startedAt: new Date(now - 3600_000).toISOString(),
          items: [item([{ weightKg: 60, reps: 8 }])],
        },
      ],
      musclesUk,
      now,
    );
    expect(by["chest"]?.status).toBe("green");
  });

  it("реально виконане вчора лишається red", () => {
    const by = computeRecoveryBy(
      [
        {
          startedAt: new Date(now - DAYMS).toISOString(),
          items: [item([{ weightKg: 60, reps: 8 }])],
        },
      ],
      musclesUk,
      now,
    );
    expect(by["chest"]?.status).toBe("red");
    expect(by["chest"]?.daysSince).toBe(1);
  });
});

describe("computeRecoveryBy — день за годинником пристрою (ADR-0078)", () => {
  const orig = process.env["TZ"];
  afterEach(() => {
    if (orig === undefined) delete process.env["TZ"];
    else process.env["TZ"] = orig;
  });
  const run = () =>
    computeRecoveryBy(
      [
        {
          // 23:30 UTC 24.11
          startedAt: "2026-11-24T23:30:00Z",
          items: [
            {
              type: "strength" as const,
              musclesPrimary: ["chest"],
              sets: [{ weightKg: 60, reps: 8 }],
            } as never,
          ],
        },
      ],
      {},
      Date.parse("2026-11-25T08:00:00Z"),
    )["chest"]?.daysSince;

  it("Нью-Йорк: 18:30 вчора і 03:00 сьогодні — 1", () => {
    process.env["TZ"] = "America/New_York";
    expect(run()).toBe(1);
  });
  it("Київ: обидва моменти в один локальний день — 0", () => {
    process.env["TZ"] = "Europe/Kyiv";
    expect(run()).toBe(0);
  });
});

describe("computeWellbeingSignal — відбір записів", () => {
  const now = Date.parse("2026-11-25T10:00:00Z");
  it("сортує за міткою часу, не за рядком (різні зсуви)", () => {
    // Рядково «+02:00» запис більший, але фактично старший.
    const s = computeWellbeingSignal(
      [
        { at: "2026-11-25T08:30:00+02:00", sleepHours: 4 }, // 06:30Z
        { at: "2026-11-25T07:00:00Z", sleepHours: 9 },
      ],
      now,
    );
    expect(s.multiplier).toBeCloseTo(0.9);
  });
  it('sleepHours "" — «не вказано», а 0 — свідоме «не спав»', () => {
    const at = "2026-11-25T07:00:00Z";
    expect(
      computeWellbeingSignal([{ at, sleepHours: "" as unknown as number }], now)
        .multiplier,
    ).toBe(1);
    // Форма приймає 0..24, чат-тул пише 0: безсонна ніч сповільнює відновлення.
    expect(
      computeWellbeingSignal([{ at, sleepHours: 0 }], now).multiplier,
    ).toBe(1.3);
  });
  it("свіжий сон 0 не поступається старішому доброму запису", () => {
    const s = computeWellbeingSignal(
      [
        { at: "2026-11-24T02:00:00Z", sleepHours: 9 },
        { at: "2026-11-25T07:00:00Z", sleepHours: 0 },
      ],
      now,
    );
    expect(s.multiplier).toBe(1.3);
  });
  it("запис із майбутнього не враховується", () => {
    const s = computeWellbeingSignal(
      [{ at: "2026-11-26T07:00:00Z", sleepHours: 4 }],
      now,
    );
    expect(s.multiplier).toBe(1);
    expect(s.usedSleep).toBe(false);
  });
});

describe("overallRecoveryLabel — підпис хаба з канонічної моделі (UNIFY 2.19)", () => {
  const chestWorkout = (startedAt: string) => ({
    startedAt,
    endedAt: startedAt,
    items: [
      {
        type: "strength",
        sets: [{ weightKg: 60, reps: 10 }],
        musclesPrimary: ["chest"],
      },
    ],
  });
  const muscles = { chest: "Груди" };

  it("без завершених тренувань — «Немає даних»", () => {
    expect(overallRecoveryLabel([], muscles, Date.now(), [])).toBe(
      "Немає даних",
    );
    expect(
      overallRecoveryLabel(
        [{ startedAt: "2026-01-10T10:00:00Z", items: [] }] as never,
        muscles,
        Date.parse("2026-01-10T12:00:00Z"),
        [],
      ),
    ).toBe("Немає даних");
  });

  it("червоний мʼяз → «Відновлення»", () => {
    expect(
      overallRecoveryLabel(
        [chestWorkout("2026-01-10T10:00:00Z")] as never,
        muscles,
        Date.parse("2026-01-10T12:00:00Z"),
        [],
      ),
    ).toBe("Відновлення");
  });

  it("жовтий мʼяз (2-3 дні) → «Часткове відновлення»", () => {
    expect(
      overallRecoveryLabel(
        [chestWorkout("2026-01-10T10:00:00Z")] as never,
        muscles,
        Date.parse("2026-01-13T10:00:00Z"),
        [],
      ),
    ).toBe("Часткове відновлення");
  });

  it("усі навантажені мʼязи зелені → «Готовий до тренування»", () => {
    expect(
      overallRecoveryLabel(
        [chestWorkout("2026-01-01T10:00:00Z")] as never,
        muscles,
        Date.parse("2026-01-10T10:00:00Z"),
        [],
      ),
    ).toBe("Готовий до тренування");
  });
});
