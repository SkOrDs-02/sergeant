// Status: Active. Regression for the SQLite meal report.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { Meal } from "@sergeant/nutrition-domain";

import { getCachedNutritionSqliteState } from "@/modules/nutrition/lib/sqliteReader";
import { notifyNutritionSqliteCacheRefresh } from "@/modules/nutrition/lib/sqliteReadGate";
import NutritionCard from "./NutritionCard";

jest.mock("@/modules/nutrition/lib/sqliteReader", () => ({
  getCachedNutritionSqliteState: jest.fn(),
}));

function meal(kcal: number): Meal {
  return {
    id: `meal-${kcal}`,
    name: "Обід",
    label: "Обід",
    time: "12:00",
    mealType: "lunch",
    macros: { kcal, protein_g: null, fat_g: null, carbs_g: null },
    source: "manual",
    macroSource: "manual",
    amount_g: null,
    foodId: null,
  };
}

it("recalculates the two periods from the refreshed meal log", () => {
  jest.useFakeTimers({ now: new Date(2026, 6, 23, 12) });
  const read = jest.mocked(getCachedNutritionSqliteState);
  const empty = jest
    .requireActual<typeof import("@/modules/nutrition/lib/sqliteReader")>(
      "@/modules/nutrition/lib/sqliteReader",
    )
    .getCachedNutritionSqliteState();
  try {
    read.mockReturnValue(empty);
    render(<NutritionCard period="week" offset={0} />);
    expect(screen.getByText("0 ккал")).toBeTruthy();

    act(() => {
      read.mockReturnValue({
        ...empty,
        log: {
          "2026-07-22": { meals: [meal(500)] },
          "2026-07-23": { meals: [meal(800)] },
          "2026-07-24": { meals: [] },
          "2026-07-16": { meals: [meal(450)] },
        },
      });
      notifyNutritionSqliteCacheRefresh();
    });

    expect(screen.getByText("650 ккал")).toBeTruthy();
    fireEvent.press(screen.getByRole("button"));
    expect(screen.getByText("Середнє/день · минулий: 450 ккал")).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});
