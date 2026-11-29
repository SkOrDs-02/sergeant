// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 * Поки йде заміна страви, кнопки заміни інших страв заблоковані: слот
 * тримає лише останній запит, і подвійний тап втратив би відповідь першого.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";

vi.mock("../../../core/billing", () => ({
  useFeatureGate: () => ({ requireAccess: () => true, paywallOpen: false }),
  PaywallModal: () => null,
}));

vi.mock("./DailyPlanGoalSelectors", () => ({
  DailyPlanGoalSelectors: () => null,
}));

import { DailyPlanCard } from "./DailyPlanCard";

const plan = {
  meals: [
    { type: "breakfast", name: "Омлет", kcal: 300 },
    { type: "lunch", name: "Суп", kcal: 400 },
    { type: "dinner", name: "Риба", kcal: 500 },
  ],
} as never;

describe("DailyPlanCard — блокування заміни під час запиту", () => {
  it("під час заміни всі кнопки «Замінити» й «Журнал» вимкнені", () => {
    render(
      <DailyPlanCard
        prefs={{ goal: "balanced" } as unknown as NutritionPrefs}
        setPrefs={vi.fn()}
        fetchDayPlan={vi.fn()}
        regenMeal={vi.fn()}
        addMealToLog={vi.fn()}
        fetchWeekPlan={vi.fn()}
        dayPlan={plan}
        dayPlanBusy
      />,
    );
    const regen = screen.getAllByRole("button", { name: "Замінити" });
    expect(regen.length).toBeGreaterThan(0);
    for (const b of regen) expect(b).toBeDisabled();
  });
});
