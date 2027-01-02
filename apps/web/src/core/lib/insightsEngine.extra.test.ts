// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  __setFinykMonoMirrorCacheForTests,
  clearFinykMonoMirrorCache,
} from "../../modules/finyk/lib/monoMirrorReader";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../modules/finyk/lib/sqliteReader";
import {
  bestHabitMonthInsight,
  generateInsights,
  workoutKcalGroups,
} from "./insightsEngine";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../modules/fizruk/lib/sqliteReader";
import {
  __setRoutineSqliteStateCacheForTests,
  __setRoutineSqliteCompletionsCacheForTests,
  clearSqliteRoutineStateCache,
  clearSqliteCompletionsCache,
} from "../../modules/routine/lib/sqliteReader";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../../modules/nutrition/lib/sqliteReader";
import type { Workout } from "@sergeant/fizruk-domain/domain";

const DAY = 86_400_000;

function clearAll() {
  localStorage.clear();
  clearFizrukSqliteCache();
  clearFinykMonoMirrorCache();
  clearFinykSqliteCache();
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  clearNutritionSqliteCache();
}

function seedFizruk(workouts: unknown[]) {
  __setFizrukSqliteCacheForTests({
    workouts: workouts as unknown as Workout[],
  });
}

/** ISO day key (UTC) for `daysAgo` days before now. */
function dayKey(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10);
}

/** Build N recent workouts spread across the last weeks for week-window insights. */
function recentWorkouts(specs: Array<{ daysAgo: number }>): unknown[] {
  return specs.map((s, i) => {
    const start = Date.now() - s.daysAgo * DAY;
    return {
      id: `rw${i}`,
      startedAt: new Date(start).toISOString(),
      endedAt: new Date(start + 3_600_000).toISOString(),
      items: [],
    };
  });
}

/** Повний день їжі (nutrition §5.2): ті самі калорії, розкладені на три типи прийомів. */
function fullDay(kcal: number) {
  return {
    meals: ["breakfast", "lunch", "dinner"].map((mealType) => ({
      mealType,
      macros: { kcal: kcal / 3 },
    })),
  };
}

describe("generateInsights — cross-module insights", () => {
  beforeEach(() => {
    // Фіксований годинник. Фікстури рахують дні від «зараз» кроком 24 год, а
    // тижні рахуються за Києвом: у тижні після переходу на зимовий час запуск
    // о 21-22 UTC клав дві тестові транзакції в один київський тиждень, і
    // тест падав залежно від години прогону CI.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-10T12:00:00Z"));
    clearAll();
  });
  afterEach(() => {
    clearAll();
    vi.useRealTimers();
  });

  // Mid-week anchor: weeksAgo*7 + 3 days lands inside a single Kyiv week
  // regardless of today's day-of-week, so 3 same-week workouts cluster cleanly.
  function weekMidDaysAgo(weeksAgo: number): number {
    return weeksAgo * 7 + 3;
  }

  it("activeWeeksSpendingInsight: produces a spending-correlation insight", () => {
    // Weeks 0 & 1 active (3 workouts each, same midweek day → same week),
    // weeks 2 & 3 rest (0 workouts).
    const specs: Array<{ daysAgo: number }> = [];
    for (const w of [0, 1]) {
      const d = weekMidDaysAgo(w);
      specs.push({ daysAgo: d }, { daysAgo: d }, { daysAgo: d });
    }
    seedFizruk(recentWorkouts(specs));

    const txs: Array<{ id: string; amount: number; time: number }> = [];
    let txId = 0;
    const addTx = (daysAgo: number, amountUah: number) => {
      txs.push({
        id: `tx${txId++}`,
        amount: -amountUah * 100,
        time: Math.floor((Date.now() - daysAgo * DAY) / 1000),
      });
    };
    // active weeks (0,1): spend 100; rest weeks (2,3): spend 1000 → active less.
    addTx(weekMidDaysAgo(0), 100);
    addTx(weekMidDaysAgo(1), 100);
    addTx(weekMidDaysAgo(2), 1000);
    addTx(weekMidDaysAgo(3), 1000);

    __setFinykMonoMirrorCacheForTests({ transactions: txs as never[] });

    const result = generateInsights();
    const ins = result.find((r) => r.id === "active_weeks_spending");
    expect(ins).toBeDefined();
    expect(ins!.iconName).toBe("lightbulb");
    // 2 тижні проти 2: кажемо, що замало, а не відсоток (2026-12-22).
    expect(ins!.stat).toBe("");
    expect(ins!.detail).toContain("Замало");
  });

  it("activeWeeksSpendingInsight: reads canonical mirror and excludes hidden/transfer transactions", () => {
    const specs: Array<{ daysAgo: number }> = [];
    for (const w of [0, 1, 2, 3]) {
      const d = weekMidDaysAgo(w);
      specs.push({ daysAgo: d }, { daysAgo: d }, { daysAgo: d });
    }
    seedFizruk(recentWorkouts(specs));

    const inner: Array<{ id: string; amount: number; time: number }> = [];
    let txId = 0;
    const addTx = (daysAgo: number, amountUah: number) => {
      inner.push({
        id: `tx${txId++}`,
        amount: -amountUah * 100,
        time: Math.floor((Date.now() - daysAgo * DAY) / 1000),
      });
    };
    // active weeks spend more → diff < 0 branch
    for (const w of [0, 1, 2, 3]) addTx(weekMidDaysAgo(w), 2000);
    for (const w of [4, 5, 6, 7]) addTx(weekMidDaysAgo(w), 100);
    // Hidden + transfer tx should be excluded — give them huge amounts.
    inner.push({
      id: "hidden1",
      amount: -999999,
      time: Math.floor((Date.now() - weekMidDaysAgo(5) * DAY) / 1000),
    });
    inner.push({
      id: "transfer1",
      amount: -999999,
      time: Math.floor((Date.now() - weekMidDaysAgo(5) * DAY) / 1000),
    });

    __setFinykMonoMirrorCacheForTests({ transactions: inner as never[] });
    __setFinykSqliteStateCacheForTests({
      hiddenTransactions: ["hidden1"],
      txCategories: { transfer1: "internal_transfer" },
    });

    const result = generateInsights();
    const ins = result.find((r) => r.id === "active_weeks_spending");
    expect(ins).toBeDefined();
    // active weeks spend more → "+" stat
    expect(ins!.stat.startsWith("+")).toBe(true);
  });

  it("bestHabitMonthInsight: produces a habit-month insight with enough completions", () => {
    const habits = [
      { id: "h1", name: "Біг", archived: false },
      { id: "h2", name: "Вода", archived: false },
    ];
    __setRoutineSqliteStateCacheForTests({ habits: habits as never });

    // Two months of completions, month A stronger than month B; ≥28 total, ≥4 weeks.
    const completions: { h1: string[]; h2: string[] } = { h1: [], h2: [] };
    // Month 2025-01: 20 days each habit (40 completions)
    for (let d = 1; d <= 20; d++) {
      const dk = `2025-01-${String(d).padStart(2, "0")}`;
      completions.h1.push(dk);
      completions.h2.push(dk);
    }
    // Month 2025-02: fewer
    for (let d = 1; d <= 5; d++) {
      const dk = `2025-02-${String(d).padStart(2, "0")}`;
      completions.h1.push(dk);
    }
    __setRoutineSqliteCompletionsCacheForTests({ completions });

    const result = generateInsights();
    const ins = result.find((r) => r.id === "best_habit_month");
    expect(ins).toBeDefined();
    expect(ins!.iconName).toBe("flame");
    expect(ins!.stat).toContain("%");
  });

  // П-18 (А), 2026-11-18: «найпослідовніший місяць» рахує той самий
  // знаменник, що модуль (`bestRoutineMonth`): заплановані дні без днів «не
  // зміг». Плоске «звички × дні місяця» віддало б січень (20/31 = 65%)
  // замість лютого (15 відміток, решта днів «не зміг» → 100%).
  it("bestHabitMonthInsight: день «не зміг» поза знаменником (П-18)", () => {
    const habit = {
      id: "h1",
      name: "Біг",
      archived: false,
      recurrence: "daily",
      startDate: "2025-01-01",
      createdAt: "2025-01-01T00:00:00.000Z",
    };
    const done: string[] = [];
    for (let d = 1; d <= 20; d++)
      done.push(`2025-01-${String(d).padStart(2, "0")}`);
    const skips: Record<string, { reason: string; at: string }> = {};
    for (let d = 1; d <= 28; d++) {
      const dk = `2025-02-${String(d).padStart(2, "0")}`;
      if (d <= 15) done.push(dk);
      else skips[dk] = { reason: "sick", at: `${dk}T08:00:00Z` };
    }
    const ins = bestHabitMonthInsight(
      {
        habits: [habit] as never,
        completions: { h1: done },
        skips: { h1: skips } as never,
      },
      "2025-03-15",
    );
    expect(ins).not.toBeNull();
    expect(ins!.detail).toBe("Лютий 2025");
    expect(ins!.stat).toBe("100%");
  });

  it("bestHabitMonthInsight: два дні нового місяця не перемагають повні", () => {
    const range = (month: string, n: number) =>
      Array.from(
        { length: n },
        (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`,
      );
    const habit = {
      id: "h1",
      name: "Біг",
      archived: false,
      recurrence: "daily",
      startDate: "2026-11-01",
    };
    const done = [
      ...range("2026-11", 15),
      ...range("2026-12", 25),
      ...range("2027-01", 2),
    ];
    const ask = (completions: string[]) =>
      bestHabitMonthInsight(
        { habits: [habit] as never, completions: { h1: completions } },
        "2027-01-02",
      );
    expect(ask(done)!.detail).toBe("Грудень 2026");
    // Один завершений місяць ні з чим порівняти.
    expect(ask(done.slice(15).concat(range("2026-12", 5)))).toBeNull();
  });

  it("workoutKcalGroups: пізнє тренування лягає на добу пристрою, як їжа", () => {
    const tz = process.env["TZ"];
    process.env["TZ"] = "UTC";
    try {
      // 23:30 за годинником пристрою, у Києві вже наступний день.
      const workout = {
        startedAt: "2026-11-10T23:30:00.000Z",
        endedAt: "2026-11-11T00:10:00.000Z",
      };
      const { logged } = workoutKcalGroups(
        [workout] as never,
        {
          "2026-11-10": fullDay(2500),
          "2026-11-11": fullDay(1900),
        } as never,
      );
      expect(logged).toEqual({ a: [2500], b: [1900] });
    } finally {
      if (tz === undefined) delete process.env["TZ"];
      else process.env["TZ"] = tz;
    }
  });

  it("workoutKcalInsight: correlates kcal on workout vs rest days", () => {
    // 10 workout days + 10 rest days, all logged with kcal.
    const workoutDays: string[] = [];
    for (let i = 0; i < 10; i++) workoutDays.push(dayKey(i * 2 + 1)); // odd days ago
    seedFizruk(
      workoutDays.map((dk, i) => {
        const start = new Date(dk + "T10:00:00.000Z").getTime();
        return {
          id: `wk${i}`,
          startedAt: new Date(start).toISOString(),
          endedAt: new Date(start + 3_600_000).toISOString(),
          items: [],
        };
      }),
    );

    const log: Record<string, { meals: Array<{ macros: { kcal: number } }> }> =
      {};
    // workout days: 3000 kcal
    for (const dk of workoutDays) {
      log[dk] = fullDay(3000);
    }
    // rest days: 2000 kcal
    for (let i = 0; i < 10; i++) {
      const dk = dayKey(i * 2 + 2); // even days ago — not workout days
      log[dk] = fullDay(2000);
    }
    __setNutritionSqliteCacheForTests({ log: log as never });

    const result = generateInsights();
    const ins = result.find((r) => r.id === "workout_kcal");
    expect(ins).toBeDefined();
    expect(ins!.iconName).toBe("leaf");
    expect(ins!.stat).toContain("ккал");
  });

  it("workoutKcalInsight: самі обіди в дні без тренувань не дають «записано більше»", () => {
    const log: Record<string, unknown> = {};
    for (let i = 0; i < 10; i++) {
      log[dayKey(i * 2 + 1)] = fullDay(2000);
      log[dayKey(i * 2 + 2)] = {
        meals: [{ mealType: "lunch", macros: { kcal: 600 } }],
      };
    }
    seedFizruk(
      Array.from({ length: 10 }, (_, i) => ({
        id: `wk${i}`,
        startedAt: `${dayKey(i * 2 + 1)}T10:00:00.000Z`,
        endedAt: `${dayKey(i * 2 + 1)}T11:00:00.000Z`,
        items: [],
      })),
    );
    __setNutritionSqliteCacheForTests({ log: log as never });
    expect(
      generateInsights().find((r) => r.id === "workout_kcal"),
    ).toBeUndefined();
  });

  it("habitWeeksKcalInsight: correlates habit completion with weekly kcal", () => {
    const habits = [{ id: "h1", name: "Біг", archived: false }];
    __setRoutineSqliteStateCacheForTests({ habits: habits as never });

    const completions: { h1: string[] } = { h1: [] };
    const log: Record<string, { meals: Array<{ macros: { kcal: number } }> }> =
      {};

    // Span ~11 recent weeks of calendar days so the engine's Kyiv week buckets
    // are fully populated. Days in the most-recent ~36 days are completed
    // (high-habit weeks); older weeks get sparse completions so they stay below
    // 70% but are not discarded by the engine's `habitDone === 0` sufficiency
    // guard. kcal is higher on high-habit days so the correlation is non-trivial.
    for (let daysAgo = 0; daysAgo < 77; daysAgo++) {
      const dk = dayKey(daysAgo);
      const high = daysAgo < 36;
      if (high) {
        completions.h1.push(dk);
        log[dk] = fullDay(2800);
      } else {
        if (daysAgo % 7 === 0) {
          completions.h1.push(dk);
        }
        log[dk] = fullDay(2000);
      }
    }
    __setRoutineSqliteCompletionsCacheForTests({ completions });
    __setNutritionSqliteCacheForTests({ log: log as never });

    const result = generateInsights();
    const ins = result.find((r) => r.id === "habit_weeks_kcal");
    expect(ins).toBeDefined();
    expect(ins!.iconName).toBe("activity");
  });

  it("returns empty when habits exist but completions are insufficient", () => {
    __setRoutineSqliteStateCacheForTests({
      habits: [{ id: "h1", name: "x", archived: false }] as never,
    });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: { h1: ["2025-01-01"] },
    });
    const result = generateInsights();
    expect(result.find((r) => r.id === "best_habit_month")).toBeUndefined();
  });
});
