import { describe, expect, it } from "vitest";
import { streakAtRiskNotificationContent } from "./streakAtRiskCopy";

const one = [{ habitId: "a", name: "Зарядка", streakDays: 5 }];
const many = [
  { habitId: "a", name: "Зарядка", streakDays: 5 },
  { habitId: "b", name: "Вода", streakDays: 21 },
  { habitId: "c", name: "Читання", streakDays: 3 },
];

describe("streakAtRiskNotificationContent", () => {
  it("одна звичка: назва й число днів", () => {
    expect(streakAtRiskNotificationContent(one, "full")).toEqual({
      title: "Серія під загрозою",
      body: "Зарядка: 5 днів поспіль. Познач сьогодні, щоб не обірвати.",
    });
  });

  it("відмінює дні: 1 день, 3 дні, 21 день", () => {
    const body = (n: number) =>
      streakAtRiskNotificationContent(
        [{ habitId: "a", name: "Х", streakDays: n }],
        "full",
      ).body;
    expect(body(3)).toContain("3 дні поспіль");
    expect(body(21)).toContain("21 день поспіль");
  });

  it("кілька звичок: кількість і найдовша", () => {
    expect(streakAtRiskNotificationContent(many, "full").body).toBe(
      "3 звички із серіями, найдовша 21 день. Познач сьогодні, щоб не обірвати.",
    );
  });

  it("приватний режим не показує назву", () => {
    const { body } = streakAtRiskNotificationContent(one, "minimal");
    expect(body).not.toContain("Зарядка");
    expect(body).toContain("5 днів поспіль");
  });
});
