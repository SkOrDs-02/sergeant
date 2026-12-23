import { describe, expect, it } from "vitest";
import { flexibleStreakBreakdown, type Habit } from "@sergeant/routine-domain";
import { graceStockLine } from "./graceStockCopy";

const TODAY = "2026-08-02";

function daily(startDate = "2026-01-01"): Habit {
  return { id: "h", name: "Зарядка", recurrence: "daily", startDate };
}

/** Ключі за N днів поспіль, що закінчуються на `endKey` включно. */
function runOfDays(endKey: string, count: number): string[] {
  const out: string[] = [];
  const d = new Date(`${endKey}T12:00:00`);
  for (let i = 0; i < count; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setDate(d.getDate() - 1);
  }
  return out.sort();
}

const line = (h: Habit, done: string[]) =>
  graceStockLine(flexibleStreakBreakdown(h, done, TODAY));

describe("graceStockLine: запас, що лишився, і коли наступна", () => {
  it("нова звичка: стартова є, зароблених немає", () => {
    expect(line(daily(), [])).toBe(
      "1 заморозка з 4 · наступна через 7 виконань",
    );
  });

  it("нічого не витрачено: стартова і дві зароблені", () => {
    expect(line(daily(), runOfDays(TODAY, 14))).toBe(
      "3 заморозки з 4 · наступна через 7 виконань",
    );
  });

  it("стартову витрачено, зароблених немає: нуль", () => {
    // 5 виконаних, пропуск 08-01, відмітка сьогодні.
    const done = [...runOfDays("2026-07-31", 5), TODAY];
    const b = flexibleStreakBreakdown(daily("2026-07-27"), done, TODAY);
    expect(b.graceRemaining).toBe(0);
    expect(graceStockLine(b)).toBe(
      "0 заморозок з 4 · наступна через 1 виконання",
    );
  });

  it("частину витрачено, запас ще є: рахує залишок", () => {
    // 12 виконаних, один пропуск: бюджет 2, витрачено 1, лишилась 1.
    const done = [...runOfDays("2026-07-30", 10), ...runOfDays(TODAY, 2)];
    const b = flexibleStreakBreakdown(daily(), done, TODAY);
    expect(b.graceRemaining).toBe(1);
    expect(graceStockLine(b)).toBe(
      "1 заморозка з 4 · наступна через 2 виконання",
    );
  });

  it("витрачено і стартову, і зароблені: нуль", () => {
    // 12 виконаних, два пропуски: бюджет 2, обидві витрачено.
    const habit = daily("2026-07-20");
    const done = runOfDays(TODAY, 14).filter(
      (k) => k !== "2026-07-24" && k !== "2026-07-30",
    );
    const b = flexibleStreakBreakdown(habit, done, TODAY);
    expect(b.graceRemaining).toBe(0);
    expect(graceStockLine(b)).toBe(
      "0 заморозок з 4 · наступна через 2 виконання",
    );
  });

  it("стеля без витрат: повний запас і більше не накопичується", () => {
    expect(line(daily(), runOfDays(TODAY, 30))).toBe(
      "4 заморозки з 4 · більше не накопичується",
    );
  });

  it("стеля з витратою: залишок і більше не накопичується", () => {
    // 30 виконаних до 07-03 + пропуск 07-03 + решта до сьогодні.
    const done = runOfDays(TODAY, 40).filter((k) => k !== "2026-07-20");
    const b = flexibleStreakBreakdown(daily(), done, TODAY);
    expect(b.graceUsed).toBe(1);
    expect(b.daysToNextGrace).toBeNull();
    expect(graceStockLine(b)).toBe("3 заморозки з 4 · більше не накопичується");
  });

  it("разова подія: порожньо", () => {
    const b = flexibleStreakBreakdown(
      { ...daily(), recurrence: "once" },
      [],
      TODAY,
    );
    expect(graceStockLine(b)).toBe("");
  });
});
