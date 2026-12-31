// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 * D6: підсумок Б/Ж/В плану поруч із цілями; нотатка, що суперечить числам,
 * не показується.
 */
import { render, screen } from "@testing-library/react";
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

const prefs = {
  goal: "balanced",
  dailyTargetKcal: 2200,
  dailyTargetProtein_g: 140,
  dailyTargetFat_g: 70,
  dailyTargetCarbs_g: 250,
} as unknown as NutritionPrefs;

function renderCard(plan: object) {
  return render(
    <DailyPlanCard
      prefs={prefs}
      setPrefs={vi.fn()}
      fetchDayPlan={vi.fn()}
      regenMeal={vi.fn()}
      addMealToLog={vi.fn()}
      fetchWeekPlan={vi.fn()}
      dayPlan={plan as never}
    />,
  );
}

const meals = [{ type: "lunch", name: "Суп", kcal: 2195 }];

describe("DailyPlanCard: макро плану проти цілей", () => {
  it("показує Б/Ж/В з цілями й текстом «нижче цілі», нотатку з оцінкою ховає", () => {
    renderCard({
      meals,
      totalKcal: 2195,
      totalProtein_g: 161,
      totalFat_g: 44,
      totalCarbs_g: 276,
      note: "Білка трохи більше за ціль, що є хорошим бонусом.",
    });
    expect(screen.getByText(/Білки 161 \/ 140 г/)).toBeInTheDocument();
    expect(
      screen.getByText(/Жири 44 \/ 70 г \(нижче цілі\)/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/хорошим бонусом/)).toBeNull();
  });

  it("макро в межах цілі: нотатка лишається", () => {
    renderCard({
      meals,
      totalKcal: 2195,
      totalProtein_g: 142,
      totalFat_g: 68,
      totalCarbs_g: 252,
      note: "Дві порції овочів на день.",
    });
    expect(screen.getByText(/Дві порції овочів/)).toBeInTheDocument();
    expect(screen.queryByText(/нижче цілі|вище цілі/)).toBeNull();
  });
});
