import {
  addDays,
  aggregateHabits,
  aggregateKcal,
  aggregateSpending,
  aggregateWorkouts,
  datesInRange,
  getPeriodRange,
  localDateKey,
} from "./hubReports.aggregation";

describe("hub reports aggregation helpers", () => {
  it("builds local date keys, date ranges, and period ranges", () => {
    const now = new Date("2026-07-23T12:00:00Z");

    expect(localDateKey(now)).toBe("2026-07-23");
    expect(localDateKey(addDays(now, 2))).toBe("2026-07-25");
    expect(
      datesInRange(new Date("2026-07-20"), new Date("2026-07-22")),
    ).toEqual(["2026-07-20", "2026-07-21", "2026-07-22"]);

    const week = getPeriodRange("week", 0, now);
    expect(localDateKey(week.start)).toBe("2026-07-20");
    expect(localDateKey(week.end)).toBe("2026-07-26");

    const previousWeek = getPeriodRange("week", -1, now);
    expect(localDateKey(previousWeek.start)).toBe("2026-07-13");
    expect(localDateKey(previousWeek.end)).toBe("2026-07-19");

    const month = getPeriodRange("month", 0, now);
    expect(localDateKey(month.start)).toBe("2026-07-01");
    expect(localDateKey(month.end)).toBe("2026-07-31");

    const previousMonth = getPeriodRange("month", -1, now);
    expect(localDateKey(previousMonth.start)).toBe("2026-06-01");
    expect(localDateKey(previousMonth.end)).toBe("2026-06-30");
  });

  it("counts completed SQLite workouts and imported epoch timestamps by local start date", () => {
    const dates = ["2026-07-20", "2026-07-21", "2026-07-22"];

    expect(
      aggregateWorkouts(
        [
          {
            startedAt: "2026-07-20T10:00:00Z",
            endedAt: "2026-07-20T11:00:00Z",
          },
          {
            startedAt: String(new Date("2026-07-21T10:00:00Z").getTime()),
            endedAt: "2026-07-21T11:00:00Z",
          },
          {
            startedAt: "2026-07-21T12:00:00Z",
            endedAt: null,
          },
          {
            startedAt: "2026-07-28T10:00:00Z",
            endedAt: "2026-07-28T11:00:00Z",
          },
          {
            startedAt: "not-a-date",
            endedAt: "2026-07-22T11:00:00Z",
          },
        ],
        dates,
      ),
    ).toEqual({
      count: 2,
      daily: {
        "2026-07-20": 1,
        "2026-07-21": 1,
      },
    });
  });

  it("returns zero workouts before the SQLite cache warms", () => {
    expect(aggregateWorkouts([], ["2026-07-20"])).toEqual({
      count: 0,
      daily: {},
    });
  });

  it("groups minor-unit spending in Kyiv and excludes hidden transactions", () => {
    expect(
      aggregateSpending(
        {
          txList: [
            {
              id: "coffee",
              amount: -5_000,
              time: new Date("2026-07-19T21:00:00Z").getTime(),
            },
            {
              id: "groceries",
              amount: -20_000,
              time: Math.floor(
                new Date("2026-07-21T10:00:00Z").getTime() / 1000,
              ),
            },
            {
              id: "income",
              amount: 50_000,
              time: new Date("2026-07-21T10:00:00Z").getTime(),
            },
            {
              id: "hidden",
              amount: -10_000,
              time: new Date("2026-07-21T10:00:00Z").getTime(),
            },
            {
              id: "outside",
              amount: -99_000,
              time: new Date("2026-07-28T10:00:00Z").getTime(),
            },
          ],
          excludedTxIds: new Set(["hidden"]),
        },
        ["2026-07-20", "2026-07-21"],
      ),
    ).toEqual({
      total: 250,
      daily: {
        "2026-07-20": 50,
        "2026-07-21": 200,
      },
    });
  });

  it("calculates habit completion percentage across active habits", () => {
    expect(
      aggregateHabits(
        {
          habits: [
            { id: "water", name: "Вода" },
            { id: "sleep", name: "Сон" },
            { id: "archived", name: "Архів", archived: true },
          ],
          completions: {
            water: ["2026-07-20", "2026-07-21"],
            sleep: ["2026-07-20"],
            archived: ["2026-07-20", "2026-07-21"],
          },
        },
        ["2026-07-20", "2026-07-21"],
      ),
    ).toEqual({
      pct: 75,
      scheduled: 4,
      daily: {
        "2026-07-20": 100,
        "2026-07-21": 50,
      },
      dailyScheduled: { "2026-07-20": 2, "2026-07-21": 2 },
    });
  });

  it("only counts scheduled days for a Monday, Wednesday and Friday habit", () => {
    const week = Array.from({ length: 7 }, (_, day) => `2026-07-${20 + day}`);
    const habit = {
      id: "training",
      name: "Розтяжка",
      recurrence: "weekly",
      weekdays: [0, 2, 4],
    };
    expect(
      aggregateHabits(
        {
          habits: [habit],
          completions: { training: ["2026-07-20", "2026-07-22", "2026-07-24"] },
        },
        week,
      ),
    ).toMatchObject({ pct: 100, scheduled: 3 });
  });

  it("returns empty habit aggregates for missing or inactive state", () => {
    expect(aggregateHabits(null, ["2026-07-20"])).toEqual({
      pct: 0,
      daily: {},
      dailyScheduled: {},
      scheduled: 0,
    });
    expect(
      aggregateHabits(
        {
          habits: [
            { id: "archived", name: "Архів", archived: true },
            {
              id: "once",
              name: "Разова",
              recurrence: "once",
              startDate: "2026-07-20",
            },
          ],
          completions: {},
        },
        ["2026-07-20"],
      ),
    ).toEqual({
      pct: 0,
      daily: {},
      dailyScheduled: {},
      scheduled: 0,
    });
  });

  it("excludes dated pauses and neutral skips without erasing completed history", () => {
    const result = aggregateHabits(
      {
        habits: [
          {
            id: "walk",
            name: "Ходьба",
            paused: true,
            pauseIntervals: [{ from: "2026-07-21", to: "2026-07-21" }],
          },
        ],
        completions: { walk: ["2026-07-20"] },
        skips: {
          walk: {
            "2026-07-22": { reason: "rest", at: "2026-07-22T12:00:00Z" },
          },
        },
      },
      ["2026-07-20", "2026-07-21", "2026-07-22", "2026-07-23"],
      {
        pausedFrom: "2026-07-23",
      },
    );
    expect(result).toEqual({
      pct: 100,
      scheduled: 1,
      dailyScheduled: {
        "2026-07-20": 1,
        "2026-07-21": 0,
        "2026-07-22": 0,
        "2026-07-23": 0,
      },
      daily: {
        "2026-07-20": 100,
        "2026-07-21": 0,
        "2026-07-22": 0,
        "2026-07-23": 0,
      },
    });
  });

  it("averages kcal over days with logged calories, with empty days retained on the chart", () => {
    expect(
      aggregateKcal(
        {
          "2026-07-20": {
            meals: [{ macros: { kcal: 800 } }, { macros: { kcal: 600 } }],
          },
          "2026-07-21": {
            meals: [{ macros: { kcal: 1000 } }, {}],
          },
          "2026-07-22": { meals: [] },
          "2026-07-23": { meals: [{ macros: { kcal: 0 } }] },
          "2026-07-28": {
            meals: [{ macros: { kcal: 9999 } }],
          },
        },
        ["2026-07-20", "2026-07-21", "2026-07-22", "2026-07-23"],
      ),
    ).toEqual({
      total: 2400,
      avg: 1200,
      daily: {
        "2026-07-20": 1400,
        "2026-07-21": 1000,
        "2026-07-22": 0,
        "2026-07-23": 0,
      },
    });
  });

  it("returns zero kcal aggregates for absent logs", () => {
    expect(aggregateKcal(null, ["2026-07-20"])).toEqual({
      total: 0,
      avg: 0,
      daily: {},
    });
  });
});
