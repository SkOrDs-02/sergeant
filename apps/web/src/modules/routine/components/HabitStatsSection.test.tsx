/** @vitest-environment jsdom */
/** Герой картки звички: серія, найдовша, усього, заморозки. */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { Habit } from "../lib/types";
import { HabitStatsSection } from "./HabitStatsSection";

afterEach(cleanup);

const habit = {
  id: "f",
  name: "Біг",
  recurrence: "flexible",
  weekdays: [],
  startDate: "2026-10-05",
  weeklyTargetHistory: [{ from: "2026-10-05", target: 3 }],
} as unknown as Habit;

describe("HabitStatsSection: гнучка звичка", () => {
  it("гнучка: тижні поспіль, тижнева ціль, без заморозок і відсотків", () => {
    const { container } = render(
      <HabitStatsSection
        habit={habit}
        completions={["2026-11-16", "2026-11-18", "2026-11-20", "2026-11-23"]}
        todayKey="2026-11-25"
        isOnce={false}
      />,
    );
    const text = container.textContent ?? "";
    expect(text).toContain("1 тиждень поспіль");
    expect(text).toContain("Цього тижня 1 з 3");
    expect(text).toContain("Усього 4 рази");
    expect(text).not.toMatch(/заморозк|%/);
  });

  it("щоденна: серія, найдовша, усього й запас заморозок видно одразу", () => {
    const { container } = render(
      <HabitStatsSection
        habit={{ id: "d", name: "Вода", recurrence: "daily" } as Habit}
        completions={["2026-11-23", "2026-11-24", "2026-11-25"]}
        todayKey="2026-11-25"
        isOnce={false}
      />,
    );
    const text = container.textContent ?? "";
    expect(text).toContain("3 дні поспіль");
    expect(text).toContain("Найдовша серія 3 · Усього 3 рази");
    expect(text).toContain("1 заморозка з 4 · наступна через 4 виконання");
  });

  it("без серії каже про це словами, разова лише «Усього»", () => {
    const daily = { id: "d", name: "Вода", recurrence: "daily" } as Habit;
    const { container, rerender } = render(
      <HabitStatsSection
        habit={daily}
        completions={[]}
        todayKey="2026-11-25"
        isOnce={false}
      />,
    );
    expect(container.textContent).toContain("Серії ще немає");
    rerender(
      <HabitStatsSection
        habit={{ ...daily, recurrence: "once" }}
        completions={["2026-11-25"]}
        todayKey="2026-11-25"
        isOnce
      />,
    );
    expect(container.textContent).toBe("Усього 1 раз");
  });
});
