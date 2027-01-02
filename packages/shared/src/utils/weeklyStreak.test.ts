/** Status: Active. Границі тижня, правила цілей і розриви серії. */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeWeeklyStreakBreakdownFromInstants,
  computeWeeklyStreakWeeksFromInstants,
  kyivWeekStartKey,
} from "./weeklyStreak";

const now = new Date("2026-04-02T10:00:00Z");
const dateOf = (value: string) => new Date(`${value}T10:00:00Z`);

afterEach(() => {
  vi.useRealTimers();
});

describe("тижнева серія", () => {
  it("враховує київський понеділок після переходу на літній час", () => {
    const before = new Date("2026-03-29T20:59:59.999Z");
    const after = Date.parse("2026-03-29T21:00:00.000Z");
    expect(kyivWeekStartKey(before.getTime())).toBe("2026-03-23");
    expect(kyivWeekStartKey(after)).toBe("2026-03-30");
    expect(
      computeWeeklyStreakBreakdownFromInstants([before, after], { now }),
    ).toEqual({
      weeks: 2,
      currentWeekWorkouts: 1,
      targetPerWeek: 1,
      currentWeekPending: false,
      brokenOnWeekStart: null,
    });
  });

  it("відділяє неділю від понеділка за годинником пристрою", () => {
    const sunday = new Date(2026, 2, 29, 23, 59);
    const monday = new Date(2026, 2, 30, 0, 1);
    const result = computeWeeklyStreakBreakdownFromInstants([sunday, monday], {
      clock: "device",
      now: monday,
    });
    expect(result.weeks).toBe(2);
    expect(result.currentWeekWorkouts).toBe(1);
  });

  it.each([
    { label: "null", instants: null },
    { label: "undefined", instants: undefined },
    { label: "невалідних дат", instants: ["invalid date", Number.NaN] },
  ])("повертає порожній результат для $label", ({ instants }) => {
    expect(computeWeeklyStreakBreakdownFromInstants(instants, { now })).toEqual(
      {
        weeks: 0,
        currentWeekWorkouts: 0,
        targetPerWeek: 1,
        currentWeekPending: false,
        brokenOnWeekStart: null,
      },
    );
  });

  it("лишає попередню серію, поки ціль поточного тижня ще відкрита", () => {
    const instants = [
      "2026-03-16",
      "2026-03-23",
      "2026-03-26",
      "2026-03-31",
    ].map(dateOf);
    expect(
      computeWeeklyStreakBreakdownFromInstants(instants, {
        now,
        targetPerWeek: 2.9,
      }),
    ).toEqual({
      weeks: 1,
      targetPerWeek: 2,
      currentWeekWorkouts: 1,
      currentWeekPending: true,
      brokenOnWeekStart: "2026-03-16",
    });
  });

  it("враховує окрему ціль на кожен тиждень", () => {
    const instants = ["2026-03-23", "2026-03-26", "2026-03-30"].map(dateOf);
    expect(
      computeWeeklyStreakBreakdownFromInstants(instants, {
        now,
        targetForWeek: (week) => (week === "2026-03-30" ? 0 : 2),
      }),
    ).toEqual({
      weeks: 2,
      targetPerWeek: 1,
      currentWeekWorkouts: 1,
      currentWeekPending: false,
      brokenOnWeekStart: null,
    });
  });

  it.each([Number.NaN, Infinity, -Infinity])(
    "замінює некоректну загальну ціль %s одиницею",
    (targetPerWeek) => {
      expect(
        computeWeeklyStreakBreakdownFromInstants([now], { now, targetPerWeek }),
      ).toMatchObject({
        weeks: 1,
        targetPerWeek: 1,
        currentWeekPending: false,
      });
    },
  );

  it("розриває серію на порожньому тижні навіть із некоректною ціллю", () => {
    const instants = [
      "2026-03-16",
      "2026-03-18",
      "2026-03-30",
      "2026-03-31",
    ].map(dateOf);
    expect(
      computeWeeklyStreakBreakdownFromInstants(instants, {
        now,
        targetPerWeek: 2,
        targetForWeek: (week) => (week === "2026-03-23" ? Number.NaN : 2),
      }),
    ).toEqual({
      weeks: 1,
      targetPerWeek: 2,
      currentWeekWorkouts: 2,
      currentWeekPending: false,
      brokenOnWeekStart: "2026-03-23",
    });
  });

  it("обмежує глибину перевірки навіть для неперервної довгої серії", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const weekMs = 7 * 24 * 60 * 60 * 1000;
    const instants = Array.from(
      { length: 525 },
      (_, index) => now.getTime() - index * weekMs,
    );
    expect(computeWeeklyStreakWeeksFromInstants(instants)).toBe(520);
  });
});
