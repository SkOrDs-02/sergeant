/** @vitest-environment jsdom */
/**
 * Картка статистики звички: для гнучкої («N разів на тиждень») у вікнах
 * 7/30/90 лише відсоток, без «N/M» (рішення власника 2026-11-29); тижневий
 * блок «N з M цього тижня» лишається (інша величина).
 */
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
  it("відсотки 7/30/90 без «N/M», тижневий блок «з» лишається", () => {
    const { container } = render(
      <HabitStatsSection
        habit={habit}
        completions={["2026-11-16", "2026-11-18", "2026-11-20", "2026-11-23"]}
        todayKey="2026-11-25"
        isOnce={false}
      />,
    );
    const text = container.textContent ?? "";
    expect(text).toContain("% за 7 / 30 / 90 д");
    expect(text).not.toMatch(/\d+\/\d+/);
    expect(text).toMatch(/Цього тижня\s*1 з 3/);
  });
});
