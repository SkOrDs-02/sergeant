// @vitest-environment jsdom
/** Status: Active */
import { fireEvent, render, screen } from "@testing-library/react";
import { flatMatch } from "@shared/testing/numberText";
import type { Meal, NutritionLog } from "@sergeant/nutrition-domain";
import { afterEach, describe, expect, it } from "vitest";
import { saveConfirmation } from "../lib/dayConfirmation";
import { LogCardAnalytics } from "./LogCardAnalytics";

const confirmedDate = "2026-06-17";
const otherDate = "2026-06-18";
const zeroDate = "2026-06-19";
const missingDate = "2026-06-20";

function meal(id: string, kcal: number | null): Meal {
  return {
    id,
    name: "Суп",
    time: "12:00",
    mealType: "lunch",
    label: "Обід",
    macros: { kcal, protein_g: 0, fat_g: null, carbs_g: null },
    source: "manual",
    macroSource: "manual",
    amount_g: null,
    foodId: null,
  };
}

afterEach(() => localStorage.removeItem("nutrition_day_confirmation_v1"));

describe("середні журналу харчування", () => {
  it("відрізняє повний день від загального середнього і скидає позначку після правки", () => {
    const confirmedMeal = meal("confirmed", 1000);
    const log: NutritionLog = {
      [confirmedDate]: { meals: [confirmedMeal] },
      [otherDate]: { meals: [meal("other", 2000)] },
      [zeroDate]: { meals: [meal("zero", 0)] },
      [missingDate]: { meals: [meal("missing", null)] },
    };
    const confirmations = saveConfirmation(
      confirmedDate,
      [confirmedMeal],
      true,
    );
    expect(confirmations).not.toBeNull();
    const { rerender } = render(
      <LogCardAnalytics
        log={log}
        selectedDate={missingDate}
        confirmations={confirmations ?? {}}
      />,
    );

    expect(screen.getByText(flatMatch(/^1 ?500 ккал$/))).toBeVisible();
    expect(
      screen.getByText(
        flatMatch(
          "Середні ккал за підтверджені дні (1 активний день) · 1000 ккал",
        ),
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByText("за 2 активні дні"));
    expect(screen.getByText(/^2026-06-19 ·/)).toHaveTextContent(
      "0 ккал · поза середнім",
    );
    expect(screen.getByText(/^2026-06-20 ·/)).toHaveTextContent(
      "Калорійність невідома",
    );
    expect(screen.getByText(/^2026-06-17 ·/)).toHaveTextContent("Усе записано");

    rerender(
      <LogCardAnalytics
        log={{ ...log, [confirmedDate]: { meals: [meal("confirmed", 1200)] } }}
        selectedDate={missingDate}
        confirmations={confirmations ?? {}}
      />,
    );
    expect(screen.getByText(flatMatch(/^1 ?600 ккал$/))).toBeVisible();
    expect(screen.queryByText(/Середні ккал за підтверджені дні/)).toBeNull();
    expect(screen.getByText(/^2026-06-17 ·/)).not.toHaveTextContent(
      "Усе записано",
    );
  });
});
