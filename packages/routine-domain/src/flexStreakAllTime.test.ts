import { describe, expect, it } from "vitest";

import { flexibleMaxStreakAllTime } from "./flexStreak.js";
import type { Habit } from "./types.js";

const dailyHabit: Habit = {
  id: "habit",
  name: "Зарядка",
  recurrence: "daily",
  startDate: "2026-01-01",
};

describe("найдовша денна серія", () => {
  it("прощає другий окремий пропуск з сьомою відміткою", () => {
    const sixMarks = [
      "2026-01-01",
      "2026-01-03",
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
    ];

    expect(flexibleMaxStreakAllTime(dailyHabit, sixMarks)).toBe(5);
    expect(
      flexibleMaxStreakAllTime(dailyHabit, [...sixMarks, "2026-01-09"]),
    ).toBe(7);
  });

  it("розділяє мовчазні пропуски причиною, але не планованою паузою", () => {
    const marks = [
      "2026-01-01",
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
      "2026-01-10",
    ];
    const habitWithPause: Habit = {
      ...dailyHabit,
      pauseIntervals: [{ from: "2026-01-03", to: "2026-01-03" }],
    };

    expect(
      flexibleMaxStreakAllTime(dailyHabit, marks, {
        skipsForHabit: {
          "2026-01-03": { reason: "sick", at: "2026-01-03T12:00:00Z" },
        },
      }),
    ).toBe(7);
    expect(flexibleMaxStreakAllTime(habitWithPause, marks)).toBe(6);
  });

  it("повертає нуль за відсутності коректних відміток", () => {
    expect(flexibleMaxStreakAllTime(dailyHabit, undefined)).toBe(0);
    expect(flexibleMaxStreakAllTime(dailyHabit, ["legacy-value"])).toBe(0);
  });

  it("рахує дні один раз для невпорядкованих відміток із дублікатами", () => {
    expect(
      flexibleMaxStreakAllTime(dailyHabit, [
        "2026-01-04",
        "legacy-value",
        "2026-01-02",
        "2026-01-04",
        "2026-01-01",
      ]),
    ).toBe(3);
  });

  it("з’єднує два виконані тижні гнучкого розкладу", () => {
    const habit: Habit = {
      ...dailyHabit,
      recurrence: "flexible",
      startDate: "2026-01-05",
      weeklyTargetHistory: [{ from: "2026-01-05", target: 3 }],
    };
    const firstWeek = ["2026-01-05", "2026-01-06", "2026-01-07"];

    expect(
      flexibleMaxStreakAllTime(habit, [
        ...firstWeek,
        "2026-01-12",
        "2026-01-13",
        "2026-01-14",
      ]),
    ).toBe(6);
    expect(
      flexibleMaxStreakAllTime(habit, [
        ...firstWeek,
        "2026-01-19",
        "2026-01-20",
        "2026-01-21",
      ]),
    ).toBe(3);
  });
});
