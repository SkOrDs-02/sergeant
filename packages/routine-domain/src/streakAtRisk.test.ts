import { describe, expect, it } from "vitest";

import { dateKeyMinusDays } from "./dateKeys.js";
import {
  STREAK_AT_RISK_MIN_DAYS,
  isStreakAtRiskAlertActive,
  isStreakAtRiskAlertEnabled,
  selectStreaksAtRisk,
  type StreakAtRiskState,
} from "./streakAtRisk.js";
import type { Habit, HabitSkip } from "./types.js";

const TODAY = "2026-08-02";

function daily(overrides: Partial<Habit> = {}): Habit {
  return {
    id: "h1",
    name: "Зарядка",
    recurrence: "daily",
    startDate: "2026-01-01",
    ...overrides,
  };
}

/** Ключі днів «сьогодні − від..до» включно (від ≤ до), напр. (1, 4). */
function daysAgo(from: number, to: number): string[] {
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(dateKeyMinusDays(TODAY, i));
  return out;
}

function stateOf(
  habit: Habit,
  done: string[],
  skips?: Record<string, HabitSkip>,
): StreakAtRiskState {
  return {
    habits: [habit],
    completions: { [habit.id]: done },
    skips: skips ? { [habit.id]: skips } : {},
  };
}

const skip: HabitSkip = { reason: "sick", at: "2026-08-02T09:00:00.000Z" };

describe("selectStreaksAtRisk", () => {
  it("заморозка є і вчора не пропущено: не нагадуємо", () => {
    const s = stateOf(daily(), daysAgo(1, 5));
    expect(selectStreaksAtRisk(s, TODAY)).toEqual([]);
  });

  it("запас заморозок 0 (стартову витрачено): нагадуємо", () => {
    // Виконано 1-3 і 5-6 днів тому, 4 дні тому мовчазний пропуск: бюджет 1
    // уже витрачено, ще один пропуск сьогодні серію не переживе.
    const s = stateOf(daily(), [...daysAgo(1, 3), ...daysAgo(5, 6)]);
    expect(selectStreaksAtRisk(s, TODAY)).toEqual([
      { habitId: "h1", name: "Зарядка", streakDays: 5 },
    ]);
  });

  it("вчора мовчазний пропуск (другий поспіль): нагадуємо навіть із заморозками", () => {
    // 8 виконаних днів дають бюджет 2, одна заморозка лишається, але два
    // мовчазні пропуски поспіль не прощаються.
    const s = stateOf(daily(), daysAgo(2, 9));
    expect(selectStreaksAtRisk(s, TODAY)).toEqual([
      { habitId: "h1", name: "Зарядка", streakDays: 8 },
    ]);
  });

  it("«не зміг» сьогодні: ні", () => {
    const s = stateOf(daily(), daysAgo(2, 9), { [TODAY]: skip });
    expect(selectStreaksAtRisk(s, TODAY)).toEqual([]);
  });

  it("уже відмічено сьогодні: ні", () => {
    const s = stateOf(daily(), [TODAY, ...daysAgo(2, 9)]);
    expect(selectStreaksAtRisk(s, TODAY)).toEqual([]);
  });

  it("датована пауза на сьогодні: ні", () => {
    const habit = daily({ pauseIntervals: [{ from: TODAY, to: null }] });
    expect(selectStreaksAtRisk(stateOf(habit, daysAgo(2, 9)), TODAY)).toEqual(
      [],
    );
  });

  it("легасі-прапор паузи: ні", () => {
    const habit = daily({ paused: true });
    expect(selectStreaksAtRisk(stateOf(habit, daysAgo(2, 9)), TODAY)).toEqual(
      [],
    );
  });

  it("архівна звичка: ні", () => {
    const habit = daily({ archived: true });
    expect(selectStreaksAtRisk(stateOf(habit, daysAgo(2, 9)), TODAY)).toEqual(
      [],
    );
  });

  it("серія коротша за поріг: ні", () => {
    expect(STREAK_AT_RISK_MIN_DAYS).toBe(3);
    // 2 виконані дні, перед ними порожнеча; сьогодні пропуск обірвав би,
    // але втрачати нічого.
    const s = stateOf(daily({ startDate: dateKeyMinusDays(TODAY, 2) }), [
      ...daysAgo(1, 2),
    ]);
    expect(selectStreaksAtRisk(s, TODAY)).toEqual([]);
  });

  it("гнучка «N разів на тиждень»: ні", () => {
    const habit = daily({ recurrence: "flexible" });
    expect(selectStreaksAtRisk(stateOf(habit, daysAgo(2, 9)), TODAY)).toEqual(
      [],
    );
  });

  it("разова звичка (once): ні", () => {
    const habit = daily({ recurrence: "once", startDate: TODAY });
    expect(selectStreaksAtRisk(stateOf(habit, daysAgo(2, 9)), TODAY)).toEqual(
      [],
    );
  });

  it("не запланована сьогодні (weekly): ні", () => {
    // 2026-08-02 це неділя (ISO-індекс 6): розклад лише пн.
    const habit = daily({ recurrence: "weekly", weekdays: [0] });
    expect(selectStreaksAtRisk(stateOf(habit, daysAgo(2, 9)), TODAY)).toEqual(
      [],
    );
  });

  it("кілька звичок: найдовша серія першою", () => {
    const a = daily({ id: "a", name: "А" });
    const b = daily({ id: "b", name: "Б" });
    const s: StreakAtRiskState = {
      habits: [a, b],
      completions: { a: daysAgo(2, 5), b: daysAgo(2, 12) },
      skips: {},
    };
    expect(selectStreaksAtRisk(s, TODAY).map((x) => x.habitId)).toEqual([
      "b",
      "a",
    ]);
  });
});

describe("isStreakAtRiskAlertEnabled", () => {
  it("відсутнє значення означає увімкнено, вимикає лише явний false", () => {
    expect(isStreakAtRiskAlertEnabled(undefined)).toBe(true);
    expect(isStreakAtRiskAlertEnabled({})).toBe(true);
    expect(
      isStreakAtRiskAlertEnabled({ routineStreakAtRiskEnabled: false }),
    ).toBe(false);
  });

  it("попередження діє лише під головним дозволом на нагадування", () => {
    expect(isStreakAtRiskAlertActive(undefined)).toBe(false);
    expect(
      isStreakAtRiskAlertActive({ routineStreakAtRiskEnabled: true }),
    ).toBe(false);
    expect(isStreakAtRiskAlertActive({ routineRemindersEnabled: true })).toBe(
      true,
    );
    expect(
      isStreakAtRiskAlertActive({
        routineRemindersEnabled: true,
        routineStreakAtRiskEnabled: false,
      }),
    ).toBe(false);
  });
});
