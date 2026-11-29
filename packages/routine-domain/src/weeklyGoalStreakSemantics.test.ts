import { describe, expect, it } from "vitest";

import { longestStreakForHabit } from "./flexStreak.js";
import { maxStreakAllTime, streakForHabit } from "./streaks.js";
import type { Habit, HabitSkip } from "./types.js";
import {
  weeklyGoalStreakBreakdown,
  weeklyGoalStreakWeeks,
} from "./weeklyGoalStreak.js";

// 2026-01-05 — понеділок. Тижні: 05–11, 12–18, 19–25, 26.01–01.02.
function habit(patch: Partial<Habit> = {}): Habit {
  return {
    id: "h1",
    name: "Зарядка",
    recurrence: "flexible",
    startDate: "2025-12-01",
    weeklyTargetHistory: [{ from: "2025-12-01", target: 3 }],
    ...patch,
  };
}

const SKIP: HabitSkip = { reason: "sick", at: "2026-01-01T09:00:00.000Z" };

const THREE_WEEKS_AROUND_PAUSE = [
  "2026-01-05",
  "2026-01-06",
  "2026-01-07",
  "2026-01-12",
  "2026-01-13",
  "2026-01-14",
  "2026-01-26",
  "2026-01-27",
  "2026-01-28",
];

describe("тижнева серія: пауза, межі звички, «не зміг»", () => {
  it("тиждень повної паузи нейтральний: не рве й не подовжує серію", () => {
    const h = habit({
      pauseIntervals: [{ from: "2026-01-19", to: "2026-01-25" }],
    });
    expect(
      weeklyGoalStreakWeeks(h, THREE_WEEKS_AROUND_PAUSE, "2026-02-01"),
    ).toBe(3);
    expect(streakForHabit(h, THREE_WEEKS_AROUND_PAUSE, "2026-02-01")).toBe(3);
    expect(maxStreakAllTime(h, THREE_WEEKS_AROUND_PAUSE)).toBe(3);
  });

  it("без паузи той самий порожній тиждень рве серію", () => {
    const h = habit();
    expect(
      weeklyGoalStreakWeeks(h, THREE_WEEKS_AROUND_PAUSE, "2026-02-01"),
    ).toBe(1);
  });

  it("поточний тиждень у паузі не рве і не додає серію", () => {
    const h = habit({
      pauseIntervals: [{ from: "2026-01-19", to: null }],
    });
    const done = [
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-12",
      "2026-01-13",
      "2026-01-14",
    ];
    const b = weeklyGoalStreakBreakdown(h, done, "2026-01-21");
    expect(b.weeks).toBe(2);
    expect(b.currentWeekPending).toBe(false);
  });

  it("звичка, створена в суботу з ціллю 5: 2 з 2 доступних — тиждень зараховано", () => {
    const h = habit({
      startDate: "2026-01-10", // субота
      weeklyTargetHistory: [{ from: "2026-01-10", target: 5 }],
    });
    const done = ["2026-01-10", "2026-01-11"];
    const b = weeklyGoalStreakBreakdown(h, done, "2026-01-11");
    expect(b.weeks).toBe(1);
    expect(b.targetPerWeek).toBe(2);
    expect(b.currentWeekPending).toBe(false);
    // Ще не відмічено неділю: тиждень «в очікуванні», серія не рветься.
    const pending = weeklyGoalStreakBreakdown(h, ["2026-01-10"], "2026-01-11");
    expect(pending.currentWeekPending).toBe(true);
    expect(pending.weeks).toBe(0);
  });

  it("частково доступний тиждень: ціль = min(ціль, доступні дні)", () => {
    // Пауза Пн-Чт: доступні Пт-Нд = 3 дні, ціль 5 → 3.
    const h = habit({
      weeklyTargetHistory: [{ from: "2025-12-01", target: 5 }],
      pauseIntervals: [{ from: "2026-01-05", to: "2026-01-08" }],
    });
    const done = ["2026-01-09", "2026-01-10", "2026-01-11"];
    expect(weeklyGoalStreakWeeks(h, done, "2026-01-11")).toBe(1);
    expect(weeklyGoalStreakWeeks(h, done.slice(0, 2), "2026-01-18")).toBe(0);
  });

  it("«не зміг» виходить з доступних днів, а не з виконаних", () => {
    const h = habit({
      weeklyTargetHistory: [{ from: "2025-12-01", target: 5 }],
    });
    // 7 днів, 3 «не зміг» → доступно 4, ціль min(5, 4) = 4.
    const skips: Record<string, HabitSkip> = {
      "2026-01-05": SKIP,
      "2026-01-06": SKIP,
      "2026-01-07": SKIP,
    };
    const done = ["2026-01-08", "2026-01-09", "2026-01-10", "2026-01-11"];
    expect(weeklyGoalStreakWeeks(h, done, "2026-01-11")).toBe(0);
    expect(
      weeklyGoalStreakWeeks(h, done, "2026-01-11", { skipsForHabit: skips }),
    ).toBe(1);
    // Без skips 4 з 5 — тиждень не зараховано.
    expect(weeklyGoalStreakWeeks(h, done, "2026-01-18")).toBe(0);
    expect(
      weeklyGoalStreakWeeks(h, done, "2026-01-18", { skipsForHabit: skips }),
    ).toBe(1);
  });

  it("endDate обрізає останній тиждень так само, як старт — перший", () => {
    const h = habit({
      weeklyTargetHistory: [{ from: "2025-12-01", target: 5 }],
      endDate: "2026-01-06",
    });
    // Доступні лише Пн-Вт: 2 з 2.
    expect(
      weeklyGoalStreakWeeks(h, ["2026-01-05", "2026-01-06"], "2026-01-18"),
    ).toBe(1);
  });

  it("найдовша серія враховує паузу й пропуски так само, як поточна", () => {
    const h = habit({
      pauseIntervals: [{ from: "2026-01-19", to: "2026-01-25" }],
    });
    expect(
      longestStreakForHabit(h, THREE_WEEKS_AROUND_PAUSE, "2026-02-01"),
    ).toBe(3);
  });
});

describe("майбутні відмітки в поточній тижневій серії", () => {
  it("поточна не обганяє найдовшу, коли в історії є відмітка після сьогодні", async () => {
    const { weeklyGoalStreakBreakdown } = await import("./weeklyGoalStreak");
    const { longestStreakForHabit } = await import("./flexStreak");
    const habit = {
      id: "f",
      name: "Біг",
      recurrence: "flexible",
      weeklyTarget: 3,
      weekdays: [],
      startDate: "2026-11-02",
      archived: false,
      paused: false,
      createdAt: "2026-11-02T08:00:00.000Z",
    } as unknown as Parameters<typeof weeklyGoalStreakBreakdown>[0];
    const marks = ["2026-11-23", "2026-11-24", "2026-11-27"];
    const today = "2026-11-25";
    const current = weeklyGoalStreakBreakdown(habit, marks, today);
    expect(current.weeks).toBe(0);
    expect(current.currentWeekWorkouts).toBe(2);
    expect(longestStreakForHabit(habit, marks, today)).toBeGreaterThanOrEqual(
      current.weeks,
    );
  });
});
