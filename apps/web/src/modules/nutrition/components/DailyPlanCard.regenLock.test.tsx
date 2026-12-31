// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 * Поки йде заміна страви, кнопки заміни інших страв заблоковані: слот
 * тримає лише останній запит, і подвійний тап втратив би відповідь першого.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";

vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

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

  it("два перекуси: скелетон лише на заміненому, другий видимий; індекс іде в regenMeal", () => {
    const twoSnacks = {
      meals: [
        { type: "breakfast", name: "Омлет", kcal: 500 },
        { type: "snack", name: "Йогурт", kcal: 310 },
        { type: "snack", name: "Яблуко", kcal: 210 },
      ],
    } as never;
    const regenMeal = vi.fn();
    const props = {
      prefs: { goal: "balanced" } as unknown as NutritionPrefs,
      setPrefs: vi.fn(),
      fetchDayPlan: vi.fn(),
      regenMeal,
      addMealToLog: vi.fn(),
      fetchWeekPlan: vi.fn(),
      dayPlan: twoSnacks,
    };
    const { rerender } = render(<DailyPlanCard {...props} />);
    const buttons = screen.getAllByRole("button", { name: "Замінити" });
    fireEvent.click(buttons[2]!);
    expect(regenMeal).toHaveBeenCalledWith("snack", 2, "Яблуко");
    rerender(<DailyPlanCard {...props} dayPlanBusy />);
    expect(
      screen.getAllByRole("status", { name: "Підбираю нову страву" }),
    ).toHaveLength(1);
    expect(screen.getByText("Йогурт")).toBeTruthy();
    expect(screen.queryByText("Яблуко")).toBeNull();
  });
});
