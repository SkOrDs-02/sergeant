import { describe, expect, it } from "vitest";

import {
  STREAK_AT_RISK_TITLE,
  streakAtRiskPath,
  streakAtRiskNotificationContent,
  streakAtRiskNotifyKey,
} from "./streakAtRiskNotification.js";

describe("streakAtRiskNotifyKey", () => {
  it("збігається з префіксом ключів нагадувань звичок і несе день пристрою", () => {
    expect(streakAtRiskNotifyKey("2026-11-29")).toBe(
      "routine_notify_streak_risk_2026-11-29",
    );
  });
});

describe("streakAtRiskNotificationContent", () => {
  it("одна звичка: назва і число днів", () => {
    expect(
      streakAtRiskNotificationContent(
        [{ name: "Зарядка", streakDays: 5 }],
        "full",
      ),
    ).toEqual({
      title: STREAK_AT_RISK_TITLE,
      body: "Зарядка: 5 днів поспіль. Познач сьогодні, щоб не обірвати.",
    });
  });

  it("приватний режим: без назви", () => {
    const { body } = streakAtRiskNotificationContent(
      [{ name: "Зарядка", streakDays: 3 }],
      "minimal",
    );
    expect(body).toBe(
      "Серія звички: 3 дні поспіль. Познач сьогодні, щоб не обірвати.",
    );
  });

  it("кілька звичок: кількість і найдовша серія", () => {
    expect(
      streakAtRiskNotificationContent(
        [
          { name: "a", streakDays: 4 },
          { name: "b", streakDays: 21 },
        ],
        "full",
      ).body,
    ).toBe(
      "2 звички із серіями, найдовша 21 день. Познач сьогодні, щоб не обірвати.",
    );
  });

  it("обирає день та єдину звичку, для кількох залишає день", () => {
    const one = { habitId: "a/b" };
    expect(streakAtRiskPath("2026-12-31", [one])).toBe(
      "/routine?routineDay=2026-12-31&habit=a%2Fb",
    );
    expect(streakAtRiskPath("2026-12-31", [one, { habitId: "x" }])).toBe(
      "/routine?routineDay=2026-12-31",
    );
  });
});
