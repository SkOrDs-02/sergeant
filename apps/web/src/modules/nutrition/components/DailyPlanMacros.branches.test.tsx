// @vitest-environment jsdom
/**
 * Last validated: 2026-07-10
 * Status: Active
 */
import { render, screen } from "@testing-library/react";
import { flatMatch } from "@shared/testing/numberText";
import { describe, expect, it } from "vitest";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";
import { MacroRatioBar, largestRemainderPercents } from "./DailyPlanMacros";

const EMPTY_PREFS = {} as NutritionPrefs;

describe("MacroRatioBar", () => {
  it("returns null when all macro targets are zero or unset", () => {
    const { container } = render(<MacroRatioBar prefs={EMPTY_PREFS} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders percentage segments when macros are set", () => {
    render(
      <MacroRatioBar
        prefs={
          {
            dailyTargetProtein_g: 100,
            dailyTargetFat_g: 50,
            dailyTargetCarbs_g: 200,
          } as NutritionPrefs
        }
      />,
    );
    expect(
      screen.getByText("Частки білків, жирів і вуглеводів"),
    ).toBeInTheDocument();
    expect(screen.getByText(flatMatch(/Б \d+ %/))).toBeInTheDocument();
  });

  it("renders only protein segment when fat and carbs are zero", () => {
    render(
      <MacroRatioBar
        prefs={
          {
            dailyTargetProtein_g: 120,
            dailyTargetFat_g: 0,
            dailyTargetCarbs_g: 0,
          } as NutritionPrefs
        }
      />,
    );
    expect(screen.getByText(flatMatch(/Б 100 %/))).toBeInTheDocument();
  });

  it("відсотки найбільшого залишку дають рівно 100 і не скидають похибку на В", () => {
    const pcts = largestRemainderPercents([26.4, 29.4, 44.2]);
    expect(pcts.reduce((a, b) => a + b, 0)).toBe(100);
    // Рівні частки: зайвий пункт отримує перший (Б).
    expect(largestRemainderPercents([1, 1, 1])).toEqual([34, 33, 33]);
    // Старий метод давав 26/29/45 → тут теж 100, але залишок іде найбільшому.
    expect(largestRemainderPercents([25.5, 29.5, 45])).toEqual([26, 29, 45]);
    // Реальний випадок: 26.4/29.4/44.2 ккал-частки не гублять пункт у В.
    expect(largestRemainderPercents([264, 294, 442])).toEqual([27, 29, 44]);
    expect(largestRemainderPercents([0, 0, 0])).toEqual([0, 0, 0]);
  });
});
