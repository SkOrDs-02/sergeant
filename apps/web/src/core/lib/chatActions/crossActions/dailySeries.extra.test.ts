// @vitest-environment jsdom
/**
 * Extra branch coverage for dailySeries.ts — exercises module-specific
 * metric readers (nutrition, fizruk, routine) that need mocked SQLite caches,
 * plus edge-case branches in resolveRange/dayRange and correlation labels.
 *
 * Complements the existing `dailySeries.test.ts` which covers the main happy
 * paths with real localStorage reads.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { buildDailySeries, computePairwiseCorrelations } from "./dailySeries";
import { formatDailySeries, getDailySeries } from "./dailySeriesTool";

// ─── Hoisted mock factories ────────────────────────────────────────────────────

const {
  mockCachedFinyk,
  mockCachedFinykMonoMirror,
  mockLoadNutritionLog,
  mockCachedNutrition,
  mockLoadRoutineState,
  mockReadFizrukWorkouts,
  mockReadFizrukDailyLog,
  mockTxStatAmount,
} = vi.hoisted(() => ({
  mockCachedFinyk: vi.fn(() => ({
    hiddenTransactions: [] as string[],
    manualExpenses: [] as unknown[],
  })),
  mockCachedFinykMonoMirror: vi.fn(() => ({
    transactions: [] as unknown[],
    accounts: [] as unknown[],
    refreshedAt: null as string | null,
  })),
  mockLoadNutritionLog: vi.fn(() => ({}) as Record<string, unknown>),
  mockCachedNutrition: vi.fn(() => ({
    waterLog: {} as Record<string, number>,
  })),
  mockLoadRoutineState: vi.fn(() => ({
    habits: [] as Array<{ id: string; archived?: boolean }>,
    completions: {} as Record<string, string[]>,
  })),
  mockReadFizrukWorkouts: vi.fn(() => [] as unknown[]),
  mockReadFizrukDailyLog: vi.fn(() => [] as unknown[]),
  mockTxStatAmount: vi.fn((t: { amount: number }) => Math.abs(t.amount) / 100),
}));

vi.mock("../../../../modules/finyk/lib/sqliteReader", () => ({
  getCachedFinykSqliteState: mockCachedFinyk,
}));

vi.mock("../../../../modules/finyk/lib/monoMirrorReader", () => ({
  getCachedFinykMonoMirrorState: mockCachedFinykMonoMirror,
  getVisibleFinykMonoMirrorState: mockCachedFinykMonoMirror,
}));

vi.mock("../../../../modules/nutrition/lib/nutritionStorage", () => ({
  loadNutritionLog: mockLoadNutritionLog,
}));

vi.mock("../../../../modules/nutrition/lib/sqliteReader", () => ({
  getCachedNutritionSqliteState: mockCachedNutrition,
}));

vi.mock("../../../../modules/routine/lib/routineStorage", () => ({
  loadRoutineState: mockLoadRoutineState,
}));

vi.mock("../fizrukActions/shared", () => ({
  readFizrukWorkouts: mockReadFizrukWorkouts,
  readFizrukDailyLog: mockReadFizrukDailyLog,
}));

vi.mock("../../../../modules/finyk/utils", () => ({
  getTxStatAmount: mockTxStatAmount,
}));

// ─── Setup ────────────────────────────────────────────────────────────────────

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T12:00:00Z"));

  // Reset all mocks to their safe defaults.
  mockCachedFinyk.mockReturnValue({
    hiddenTransactions: [],
    manualExpenses: [],
  });
  mockCachedFinykMonoMirror.mockReturnValue({
    transactions: [],
    accounts: [],
    refreshedAt: null,
  });
  mockLoadNutritionLog.mockReturnValue({});
  mockCachedNutrition.mockReturnValue({ waterLog: {} });
  mockLoadRoutineState.mockReturnValue({ habits: [], completions: {} });
  mockReadFizrukWorkouts.mockReturnValue([]);
  mockReadFizrukDailyLog.mockReturnValue([]);
  mockTxStatAmount.mockImplementation(
    (t: { amount: number }) => Math.abs(t.amount) / 100,
  );
});

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.resetAllMocks();
});

// ─── resolveRange edge branches ───────────────────────────────────────────────

describe("getDailySeries — resolveRange invalid period_days", () => {
  it("negative period_days falls back to default 60-day window", () => {
    const out = getDailySeries({
      name: "get_daily_series",
      input: {
        metrics: ["spending"],
        period_days: -10,
      } as import("../types").GetDailySeriesAction["input"] & {
        period_days?: number;
      },
    });
    const header = out.split("\n").find((l) => l.startsWith("Ряди метрик"));
    expect(header).toContain("60 днів");
  });

  it("NaN period_days falls back to default 60-day window", () => {
    const out = getDailySeries({
      name: "get_daily_series",
      input: {
        metrics: ["spending"],
        period_days: NaN,
      } as import("../types").GetDailySeriesAction["input"] & {
        period_days?: number;
      },
    });
    const header = out.split("\n").find((l) => l.startsWith("Ряди метрик"));
    expect(header).toContain("60 днів");
  });

  it("zero period_days falls back to default 60-day window", () => {
    const out = getDailySeries({
      name: "get_daily_series",
      input: {
        metrics: ["spending"],
        period_days: 0,
      } as import("../types").GetDailySeriesAction["input"] & {
        period_days?: number;
      },
    });
    const header = out.split("\n").find((l) => l.startsWith("Ряди метрик"));
    expect(header).toContain("60 днів");
  });
});

// ─── buildDailySeries — reversed/invalid date range ──────────────────────────

describe("buildDailySeries — reversed date range", () => {
  it("from > to produces an empty days array", () => {
    const s = buildDailySeries(["spending"], {
      from: "2026-04-22",
      to: "2026-04-20",
    });
    expect(s.days).toHaveLength(0);
    expect(s.raw["spending"]).toHaveLength(0);
  });

  it("from === to produces exactly one day", () => {
    const s = buildDailySeries(["spending"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.days).toHaveLength(1);
    expect(s.days[0]).toBe("2026-04-22");
  });
});

// ─── readFinyk — hidden transaction filtering ─────────────────────────────────

describe("buildDailySeries — hidden transactions excluded", () => {
  it("hides a spending tx whose id is in hiddenTransactions", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    // finyk_tx_cache is tombstoned — seed the canonical Mono mirror cache.
    mockCachedFinykMonoMirror.mockReturnValue({
      transactions: [
        { id: "hidden-1", amount: -5000 * 100, time: nowSec },
        { id: "visible-1", amount: -2000 * 100, time: nowSec },
      ],
      accounts: [],
      refreshedAt: new Date().toISOString(),
    });
    mockCachedFinyk.mockReturnValue({
      hiddenTransactions: ["hidden-1"],
      manualExpenses: [],
    });

    const s = buildDailySeries(["spending"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    const col = s.raw["spending"]!;
    // Only the visible tx contributes — 2000 грн, not 7000.
    expect(col[0]).toBe(2000);
  });

  it("income path: tx with amount > 0 is included in income metric", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    // finyk_tx_cache is tombstoned — seed the canonical Mono mirror cache.
    mockCachedFinykMonoMirror.mockReturnValue({
      transactions: [{ id: "income-1", amount: 3000 * 100, time: nowSec }],
      accounts: [],
      refreshedAt: new Date().toISOString(),
    });

    const s = buildDailySeries(["income"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    const col = s.raw["income"]!;
    expect(col[0]).toBe(3000);
  });
});

// ─── Ручні витрати у всесвіті витрат (F7, 2026-08-07) ────────────────────────

describe("buildDailySeries — manual expenses included (F7)", () => {
  it("spending: ручна витрата без жодної Mono-операції потрапляє в серію", () => {
    // Регресія F7 (репетиція бета-прогону): раніше читалось лише
    // Mono-дзеркало, і manual-only акаунт мав порожню серію spending.
    mockCachedFinyk.mockReturnValue({
      hiddenTransactions: [],
      manualExpenses: [
        {
          id: "m-1",
          date: "2026-04-22T10:00:00.000Z",
          description: "Кава",
          amount: 150,
          category: "food",
        },
      ],
    });

    const s = buildDailySeries(["spending"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["spending"]![0]).toBe(150);
  });

  it("spending: банк і ручний світ сумуються в одному дні", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    mockCachedFinykMonoMirror.mockReturnValue({
      transactions: [{ id: "bank-1", amount: -2000 * 100, time: nowSec }],
      accounts: [],
      refreshedAt: new Date().toISOString(),
    });
    mockCachedFinyk.mockReturnValue({
      hiddenTransactions: [],
      manualExpenses: [
        {
          id: "m-2",
          date: "2026-04-22T10:00:00.000Z",
          description: "Продукти",
          amount: 500,
          category: "food",
        },
      ],
    });

    const s = buildDailySeries(["spending"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["spending"]![0]).toBe(2500);
  });

  it("income: ручний запис із kind='income' потрапляє в серію доходу", () => {
    mockCachedFinyk.mockReturnValue({
      hiddenTransactions: [],
      manualExpenses: [
        {
          id: "m-3",
          date: "2026-04-22T10:00:00.000Z",
          description: "Фриланс",
          amount: 700,
          category: "salary",
          kind: "income",
        },
      ],
    });

    const s = buildDailySeries(["income"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["income"]![0]).toBe(700);
  });
});

// ─── Nutrition metric readers ─────────────────────────────────────────────────

describe("buildDailySeries — nutrition metrics", () => {
  it("kcal: sums kcal from meals for each day", () => {
    mockLoadNutritionLog.mockReturnValue({
      "2026-04-22": {
        meals: [{ macros: { kcal: 500, protein_g: 30 } }],
      },
    });

    const s = buildDailySeries(["kcal"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["kcal"]![0]).toBe(500);
  });

  it("неповний день їжі лишається в таблиці, але не в порівнянні", () => {
    const meal = (mealType: string, kcal: number) => ({
      mealType,
      macros: { kcal, protein_g: 10 },
    });
    mockLoadNutritionLog.mockReturnValue({
      "2026-04-21": { meals: [meal("snack", 320)] },
      "2026-04-22": {
        meals: [
          meal("breakfast", 500),
          meal("lunch", 800),
          meal("dinner", 700),
        ],
      },
    });

    const s = buildDailySeries(["kcal"], {
      from: "2026-04-21",
      to: "2026-04-22",
      today: "2026-04-23",
    });
    expect(s.raw["kcal"]).toEqual([320, 2000]);
    expect([...s.foodDays!.withoutLow]).toEqual(["2026-04-22"]);
    expect([...s.foodDays!.complete]).toEqual(["2026-04-22"]);
  });

  it("protein: sums protein_g from meals for each day", () => {
    mockLoadNutritionLog.mockReturnValue({
      "2026-04-22": {
        meals: [
          { macros: { kcal: 300, protein_g: 25 } },
          { macros: { kcal: 200, protein_g: 15 } },
        ],
      },
    });

    const s = buildDailySeries(["protein"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["protein"]![0]).toBe(40);
  });

  it("day with zero sum is not recorded in the output (only positive values)", () => {
    mockLoadNutritionLog.mockReturnValue({
      "2026-04-22": {
        meals: [{ macros: { kcal: 0, protein_g: 0 } }],
      },
    });

    const s = buildDailySeries(["kcal"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    // sum = 0 → not stored → undefined
    expect(s.raw["kcal"]![0]).toBeUndefined();
  });

  it("water: reads from getCachedNutritionSqliteState waterLog", () => {
    mockCachedNutrition.mockReturnValue({
      waterLog: { "2026-04-22": 1500 },
    });

    const s = buildDailySeries(["water"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["water"]![0]).toBe(1500);
  });

  it("water: days with 0 ml are not included", () => {
    mockCachedNutrition.mockReturnValue({
      waterLog: { "2026-04-22": 0 },
    });

    const s = buildDailySeries(["water"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    // 0 is falsy branch → not stored
    expect(s.raw["water"]![0]).toBeUndefined();
  });
});

// ─── Fizruk metric readers ────────────────────────────────────────────────────

describe("buildDailySeries — fizruk metrics", () => {
  it("workouts: counts completed workouts per day", () => {
    mockReadFizrukWorkouts.mockReturnValue([
      {
        startedAt: "2026-04-22T10:00:00Z",
        endedAt: "2026-04-22T11:00:00Z",
        items: [],
      },
      {
        startedAt: "2026-04-22T14:00:00Z",
        endedAt: "2026-04-22T15:00:00Z",
        items: [],
      },
    ]);

    const s = buildDailySeries(["workouts"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["workouts"]![0]).toBe(2);
  });

  it("workouts: skips workouts missing startedAt or endedAt", () => {
    mockReadFizrukWorkouts.mockReturnValue([
      { startedAt: null, endedAt: "2026-04-22T11:00:00Z", items: [] },
      { startedAt: "2026-04-22T14:00:00Z", endedAt: null, items: [] },
    ]);

    const s = buildDailySeries(["workouts"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["workouts"]![0]).toBeUndefined();
  });

  it("workout_volume: sums weightKg × reps across sets", () => {
    mockReadFizrukWorkouts.mockReturnValue([
      {
        startedAt: "2026-04-22T10:00:00Z",
        endedAt: "2026-04-22T11:00:00Z",
        items: [
          {
            sets: [
              { weightKg: 60, reps: 5 },
              { weightKg: 70, reps: 3 },
            ],
          },
        ],
      },
    ]);

    const s = buildDailySeries(["workout_volume"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    // 60*5 + 70*3 = 300 + 210 = 510
    expect(s.raw["workout_volume"]![0]).toBe(510);
  });

  it("workout_volume: незроблений рядок плану (done: false) і розминка поза обʼємом", () => {
    mockReadFizrukWorkouts.mockReturnValue([
      {
        startedAt: "2026-04-22T10:00:00Z",
        endedAt: "2026-04-22T11:00:00Z",
        items: [
          {
            sets: [
              { weightKg: 60, reps: 5 },
              { weightKg: 80, reps: 5, done: false },
              { weightKg: 20, reps: 10, setType: "warmup" },
            ],
          },
        ],
      },
    ]);

    const s = buildDailySeries(["workout_volume"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["workout_volume"]![0]).toBe(300);
  });

  it("workout_volume: workout with zero volume is not stored", () => {
    mockReadFizrukWorkouts.mockReturnValue([
      {
        startedAt: "2026-04-22T10:00:00Z",
        endedAt: "2026-04-22T11:00:00Z",
        items: [{ sets: [{ weightKg: 0, reps: 0 }] }],
      },
    ]);

    const s = buildDailySeries(["workout_volume"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["workout_volume"]![0]).toBeUndefined();
  });

  it("weight: reads weightKg from daily log entries", () => {
    mockReadFizrukDailyLog.mockReturnValue([
      { at: "2026-04-22T09:00:00Z", weightKg: 78.5 },
    ]);

    const s = buildDailySeries(["weight"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["weight"]![0]).toBe(78.5);
  });

  it("wellbeing: reads moodScore from daily log entries", () => {
    mockReadFizrukDailyLog.mockReturnValue([
      { at: "2026-04-22T09:00:00Z", moodScore: 4 },
    ]);

    const s = buildDailySeries(["wellbeing"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["wellbeing"]![0]).toBe(4);
  });

  it("wellbeing: falls back to mood when moodScore is absent", () => {
    mockReadFizrukDailyLog.mockReturnValue([
      { at: "2026-04-22T09:00:00Z", moodScore: undefined, mood: 3 },
    ]);

    const s = buildDailySeries(["wellbeing"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["wellbeing"]![0]).toBe(3);
  });

  it("weight: entries without `at` are skipped", () => {
    mockReadFizrukDailyLog.mockReturnValue([{ at: null, weightKg: 80 }]);

    const s = buildDailySeries(["weight"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["weight"]![0]).toBeUndefined();
  });
});

// ─── Routine / habit_rate readers ────────────────────────────────────────────

describe("buildDailySeries — habit_rate readers", () => {
  it("habit_rate without habitId: computes % of active habits completed per day", () => {
    mockLoadRoutineState.mockReturnValue({
      habits: [
        { id: "h1", archived: false },
        { id: "h2", archived: false },
      ],
      completions: {
        h1: ["2026-04-22"],
        h2: ["2026-04-22"],
      },
    });

    const s = buildDailySeries(["habit_rate"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    // 2 of 2 active → 100%
    expect(s.raw["habit_rate"]![0]).toBe(100);
  });

  it("habit_rate with habitId: marks completion days as 100", () => {
    mockLoadRoutineState.mockReturnValue({
      habits: [
        { id: "h1", archived: false },
        { id: "h2", archived: false },
      ],
      completions: {
        h1: ["2026-04-22"],
        h2: [],
      },
    });

    const s = buildDailySeries(["habit_rate"], {
      from: "2026-04-22",
      to: "2026-04-22",
      habitId: "h1",
    });
    // habitId specific — h1 completed on 2026-04-22 → 100
    expect(s.raw["habit_rate"]![0]).toBe(100);
  });

  it("habit_rate with habitId: non-completion day is undefined", () => {
    mockLoadRoutineState.mockReturnValue({
      habits: [{ id: "h1", archived: false }],
      completions: { h1: [] },
    });

    const s = buildDailySeries(["habit_rate"], {
      from: "2026-04-22",
      to: "2026-04-22",
      habitId: "h1",
    });
    expect(s.raw["habit_rate"]![0]).toBeUndefined();
  });

  it("habit_rate: archived habits are excluded from the count", () => {
    mockLoadRoutineState.mockReturnValue({
      habits: [
        { id: "h1", archived: false },
        { id: "h2", archived: true },
      ],
      completions: {
        h1: ["2026-04-22"],
      },
    });

    const s = buildDailySeries(["habit_rate"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    // Only h1 is active, h1 is done → 100%
    expect(s.raw["habit_rate"]![0]).toBe(100);
  });

  it("habit_rate: no active habits returns empty map", () => {
    mockLoadRoutineState.mockReturnValue({
      habits: [{ id: "h1", archived: true }],
      completions: { h1: ["2026-04-22"] },
    });

    const s = buildDailySeries(["habit_rate"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    expect(s.raw["habit_rate"]![0]).toBeUndefined();
  });
});

// ─── getDailySeries — habit_id in input ───────────────────────────────────────

describe("getDailySeries — habit_id input", () => {
  it("passes habitId through when habit_id is a non-empty string", () => {
    mockLoadRoutineState.mockReturnValue({
      habits: [{ id: "abc", archived: false }],
      completions: { abc: ["2026-04-22"] },
    });

    const out = getDailySeries({
      name: "get_daily_series",
      input: {
        metrics: ["habit_rate"],
        date_from: "2026-04-22",
        date_to: "2026-04-22",
        habit_id: "abc",
      },
    });
    // Should show data for that habit's completion day.
    expect(out).toContain("habit_rate");
    expect(out).toContain("2026-04-22");
  });

  it("ignores whitespace-only habit_id (treats as no habitId)", () => {
    mockLoadRoutineState.mockReturnValue({
      habits: [{ id: "h1", archived: false }],
      completions: { h1: ["2026-04-22"] },
    });

    const out = getDailySeries({
      name: "get_daily_series",
      input: {
        metrics: ["habit_rate"],
        date_from: "2026-04-22",
        date_to: "2026-04-22",
        habit_id: "   ",
      },
    });
    expect(out).toContain("habit_rate");
  });
});

// ─── formatDailySeries — single metric (no correlation block) ─────────────────

describe("formatDailySeries — single metric branch", () => {
  it("single metric: no correlation section rendered (metrics.length < 2)", () => {
    const s = {
      from: "2026-01-01",
      to: "2026-01-04",
      days: ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"],
      raw: { spending: [100, 200, 300, 400] } as Record<
        string,
        (number | undefined)[]
      >,
      metrics: ["spending"] as import("./dailySeries").DailyMetric[],
    };
    const out = formatDailySeries(s, [], "zero");
    expect(out).not.toContain("Кореляції");
    expect(out).toContain("Підсумки");
    expect(out).toContain("spending");
  });
});

// ─── formatDailySeries — moderate / weak / absent correlation labels ──────────

describe("buildDailySeries — записи Фізрука", () => {
  const workout = (day: string, weightKg: number) => ({
    startedAt: `${day}T10:00:00.000Z`,
    endedAt: `${day}T11:00:00.000Z`,
    items: [{ sets: [{ weightKg, reps: 10 }] }],
  });

  it("тренування без ваги не стає днем відпочинку", () => {
    mockReadFizrukWorkouts.mockReturnValue([
      workout("2026-04-10", 50),
      workout("2026-04-12", 0),
    ]);
    const s = buildDailySeries(["workout_volume", "workouts"], {
      from: "2026-04-10",
      to: "2026-04-13",
    });
    expect(s.raw["workout_volume"]).toEqual([500, 0, undefined, 0]);
    expect(s.raw["workouts"]).toEqual([1, 0, 1, 0]);
    mockReadFizrukWorkouts.mockReturnValue([]);
  });

  it("самопочуття дня береться з останнього запису, у якому б порядку вони не лежали", () => {
    const rows = [
      { at: "2026-04-10T20:00:00.000Z", moodScore: 5 },
      { at: "2026-04-10T08:00:00.000Z", moodScore: 1 },
    ];
    for (const log of [rows, [...rows].reverse()]) {
      mockReadFizrukDailyLog.mockReturnValue(log);
      const s = buildDailySeries(["wellbeing"], {
        from: "2026-04-10",
        to: "2026-04-10",
      });
      expect(s.raw["wellbeing"]).toEqual([5]);
    }
    mockReadFizrukDailyLog.mockReturnValue([]);
  });
});

describe("formatDailySeries — correlation strength labels", () => {
  // Перемішана послідовність: із рівною рампою все пояснив би тренд.
  const x = [
    5, 1, 8, 3, 10, 2, 7, 4, 9, 6, 12, 15, 11, 14, 13, 20, 16, 19, 17, 18,
  ];
  const MIXED = Array.from({ length: 60 }, (_, i) => x[(i * 7) % 20]!);
  const text = (income: number[]) => {
    const s = {
      from: "2026-01-01",
      to: "2026-03-01",
      days: MIXED.map((_, i) => String(i)),
      raw: { spending: MIXED, income } as Record<string, number[]>,
      metrics: ["spending", "income"] as import("./dailySeries").DailyMetric[],
    };
    return formatDailySeries(s, computePairwiseCorrelations(s), "zero");
  };
  const noisy = (sign: number) =>
    MIXED.map((v, i) => sign * v + ((i * 13) % 17) * 1.4);

  it("помірний прямий і помірний зворотній", () => {
    expect(text(noisy(1))).toContain("помірний прямий");
    expect(text(noisy(-1))).toContain("помірний зворотній");
  });

  it("нижче порога модель отримує «звʼязку не видно» і сам поріг", () => {
    const out = text(MIXED.map((_, i) => (i * 13) % 17));
    expect(out).toContain("звʼязку не видно, для 60 днів потрібно від 0.40");
  });
});

// ─── getDailySeries — fill mode branches ─────────────────────────────────────

describe("getDailySeries — fill=null via executor", () => {
  it("explicitly passes fill=null and produces empty cells in table", () => {
    mockLoadNutritionLog.mockReturnValue({
      "2026-04-22": { meals: [{ macros: { kcal: 500, protein_g: 30 } }] },
    });

    const out = getDailySeries({
      name: "get_daily_series",
      input: {
        metrics: ["kcal"],
        date_from: "2026-04-20",
        date_to: "2026-04-22",
        fill: "null",
      },
    });
    // 2026-04-20 and 2026-04-21 have no data → empty cells with fill=null
    const lines = out.split("\n");
    const emptyLine = lines.find(
      (l) => l === "2026-04-20," || l === "2026-04-21,",
    );
    expect(emptyLine).toBeDefined();
  });

  it("fill=zero (default) лишає день без запису їжі порожнім, не 0 ккал", () => {
    mockLoadNutritionLog.mockReturnValue({
      "2026-04-22": { meals: [{ macros: { kcal: 600, protein_g: 40 } }] },
    });

    const out = getDailySeries({
      name: "get_daily_series",
      input: {
        metrics: ["kcal"],
        date_from: "2026-04-20",
        date_to: "2026-04-22",
        fill: "zero",
      },
    });
    const lines = out.split("\n");
    expect(lines).toContain("2026-04-20,");
    expect(lines).not.toContain("2026-04-20,0");
  });
});

// ─── formatDailySeries — ≥2 metrics with 0 correlations (insufficient data) ──

describe("formatDailySeries — 2+ metrics but no correlation points", () => {
  it("shows недостатньо спільних днів when no pair has ≥4 shared data points", () => {
    // Only 3 days, only one metric has data → no pairwise-complete days.
    const s = {
      from: "2026-01-01",
      to: "2026-01-03",
      days: ["2026-01-01", "2026-01-02", "2026-01-03"],
      raw: {
        spending: [100, undefined, undefined] as (number | undefined)[],
        kcal: [undefined, 500, undefined] as (number | undefined)[],
      } as Record<string, (number | undefined)[]>,
      metrics: ["spending", "kcal"] as import("./dailySeries").DailyMetric[],
    };
    const corr = computePairwiseCorrelations(s);
    expect(corr).toHaveLength(0);
    const out = formatDailySeries(s, corr, "zero");
    expect(out).toContain("Кореляції");
    expect(out).toContain("недостатньо спільних днів");
  });
});

// ─── summariseMetric — trend directions ──────────────────────────────────────

describe("summariseMetric — trend arrows via formatDailySeries", () => {
  it("flat trend (→) when first half mean equals second half mean", () => {
    const s = {
      from: "2026-01-01",
      to: "2026-01-04",
      days: ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"],
      raw: {
        spending: [100, 100, 100, 100] as (number | undefined)[],
      } as Record<string, (number | undefined)[]>,
      metrics: ["spending"] as import("./dailySeries").DailyMetric[],
    };
    const out = formatDailySeries(s, [], "zero");
    expect(out).toContain("→");
  });

  it("no trend when present.length < 4", () => {
    const s = {
      from: "2026-01-01",
      to: "2026-01-03",
      days: ["2026-01-01", "2026-01-02", "2026-01-03"],
      raw: {
        spending: [100, 200, 300] as (number | undefined)[],
      } as Record<string, (number | undefined)[]>,
      metrics: ["spending"] as import("./dailySeries").DailyMetric[],
    };
    const out = formatDailySeries(s, [], "zero");
    // No trend arrow when length < 4 (summariseMetric only adds trend for >= 4).
    expect(out).not.toContain("↑");
    expect(out).not.toContain("↓");
    expect(out).not.toContain("→");
  });
});

// ─── formatDailySeries — truncation when days > MAX_TABLE_ROWS (90) ──────────

describe("formatDailySeries — table truncation for large date ranges", () => {
  it("shows truncation label when range has more than 90 days", () => {
    // Build a 100-day range.
    const days: string[] = [];
    const raw: (number | undefined)[] = [];
    const start = Date.parse("2026-01-01T12:00:00Z");
    for (let i = 0; i < 100; i++) {
      const d = new Date(start + i * 86_400_000);
      days.push(
        `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`,
      );
      raw.push(i + 1);
    }
    const s = {
      from: days[0]!,
      to: days[days.length - 1]!,
      days,
      raw: { spending: raw } as Record<string, (number | undefined)[]>,
      metrics: ["spending"] as import("./dailySeries").DailyMetric[],
    };
    const out = formatDailySeries(s, [], "zero");
    expect(out).toContain("останні 90 з 100 днів");
  });

  it("no truncation label when range is exactly 90 days", () => {
    const days: string[] = [];
    const raw: (number | undefined)[] = [];
    const start = Date.parse("2026-01-01T12:00:00Z");
    for (let i = 0; i < 90; i++) {
      const d = new Date(start + i * 86_400_000);
      days.push(
        `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`,
      );
      raw.push(i + 1);
    }
    const s = {
      from: days[0]!,
      to: days[days.length - 1]!,
      days,
      raw: { spending: raw } as Record<string, (number | undefined)[]>,
      metrics: ["spending"] as import("./dailySeries").DailyMetric[],
    };
    const out = formatDailySeries(s, [], "zero");
    expect(out).not.toContain("останні");
    // Should just say "Таблиця:" without qualification.
    expect(out).toContain("Таблиця:\n");
  });
});

// ─── getDailySeries — null/undefined input fallback ──────────────────────────

describe("getDailySeries — null input fallback", () => {
  it("treats null input as empty metrics → returns missing-metrics error", () => {
    const out = getDailySeries({
      name: "get_daily_series",
      input:
        null as unknown as import("../types").GetDailySeriesAction["input"],
    });
    expect(out).toContain("Вкажи 1-");
  });
});

// ─── parseMetrics — MAX_METRICS cap ─────────────────────────────────────────

describe("getDailySeries — MAX_METRICS capping", () => {
  it("ignores metrics beyond the MAX_METRICS (6) limit", () => {
    // All 10 metrics requested; only the first 6 should appear in output.
    const out = getDailySeries({
      name: "get_daily_series",
      input: {
        metrics: [
          "spending",
          "income",
          "kcal",
          "protein",
          "water",
          "workout_volume",
          "workouts", // this and below should be silently dropped
          "weight",
          "wellbeing",
          "habit_rate",
        ],
        date_from: "2026-04-22",
        date_to: "2026-04-22",
      },
    });
    // Header lists only the first 6 metrics with their units.
    expect(out).toContain("spending");
    expect(out).toContain("workout_volume");
    // workouts is the 7th → should NOT appear in the metrics header.
    expect(out).not.toContain("workouts=шт");
  });

  it("silently drops unknown metric names before applying the cap", () => {
    const out = getDailySeries({
      name: "get_daily_series",
      input: {
        metrics: ["spending", "NOT_A_METRIC", "kcal"],
        date_from: "2026-04-22",
        date_to: "2026-04-22",
      },
    });
    // Valid metrics appear; unknown string silently dropped.
    expect(out).toContain("spending");
    expect(out).toContain("kcal");
    expect(out).not.toContain("NOT_A_METRIC");
  });
});

// ─── resolveRange — explicit date_to ─────────────────────────────────────────

describe("getDailySeries — explicit date_to overrides today", () => {
  it("date_to accepted as ISO string sets the upper bound", () => {
    const out = getDailySeries({
      name: "get_daily_series",
      input: {
        metrics: ["spending"],
        date_from: "2026-04-18",
        date_to: "2026-04-20",
      },
    });
    const header = out.split("\n").find((l) => l.startsWith("Ряди метрик"));
    expect(header).toContain("2026-04-18");
    expect(header).toContain("2026-04-20");
    expect(header).toContain("3 днів");
  });
});

// ─── fizruk — item with undefined sets ───────────────────────────────────────

describe("buildDailySeries — fizruk workout item with undefined/empty sets", () => {
  it("workout_volume: item without sets treated as 0 volume (not stored)", () => {
    mockReadFizrukWorkouts.mockReturnValue([
      {
        startedAt: "2026-04-22T10:00:00Z",
        endedAt: "2026-04-22T11:00:00Z",
        items: [{ sets: undefined }],
      },
    ]);

    const s = buildDailySeries(["workout_volume"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    // undefined sets → reduce over [] → volume=0 → not stored.
    expect(s.raw["workout_volume"]![0]).toBeUndefined();
  });

  it("wellbeing: entry with null moodScore and null mood → not stored (NaN-safe)", () => {
    mockReadFizrukDailyLog.mockReturnValue([
      { at: "2026-04-22T09:00:00Z", moodScore: null, mood: null },
    ]);

    const s = buildDailySeries(["wellbeing"], {
      from: "2026-04-22",
      to: "2026-04-22",
    });
    // value = null ?? null → null; typeof null !== "number" → not stored.
    expect(s.raw["wellbeing"]![0]).toBeUndefined();
  });
});
