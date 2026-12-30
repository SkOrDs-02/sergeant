// @vitest-environment jsdom
/**
 * Last validated: 2026-12-30
 * Status: Active
 * Повтор прийому бере попередній день від дати Журналу.
 */
import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Meal, NutritionLog } from "@sergeant/nutrition-domain";
import type { ToastApi } from "@shared/hooks/useToast";
import {
  useCopyYesterdayMeals,
  yesterdayMealsOf,
} from "./useCopyYesterdayMeals";

function meal(id: string, mealType: Meal["mealType"], kcal: number): Meal {
  return {
    id,
    name: id,
    time: "19:00",
    mealType,
    label: "",
    macros: { kcal, protein_g: 1, fat_g: 1, carbs_g: 1 },
    source: "manual",
    macroSource: "manual",
    amount_g: 100,
    foodId: null,
  };
}

it("копіює тільки обрану вечерю за попередній день через межу року", () => {
  const nutritionLog: NutritionLog = {
    "2026-12-31": {
      meals: [meal("Омлет", "breakfast", 310), meal("Лосось", "dinner", 655)],
    },
    "2027-01-01": { meals: [meal("Йогурт", "breakfast", 118)] },
  };
  const log = {
    nutritionLog,
    getActiveDate: () => "2027-01-01",
    handleCopyMeals: vi.fn(() => ["c1"]),
    handleRemoveMeal: vi.fn(),
  };
  const toast = { show: vi.fn(), success: vi.fn() } as unknown as ToastApi;
  const { result } = renderHook(() => useCopyYesterdayMeals({ log, toast }));
  vi.useFakeTimers({ now: new Date(2027, 0, 2, 12) });
  try {
    result.current(yesterdayMealsOf(log, "dinner"), "dinner");
  } finally {
    vi.useRealTimers();
  }
  expect(log.handleCopyMeals).toHaveBeenCalledWith(
    [expect.objectContaining({ id: "Лосось" })],
    "2027-01-01",
    "dinner",
  );
  expect(toast.show).toHaveBeenCalledOnce();
  expect(vi.mocked(toast.show).mock.calls[0]?.[0]).toBe(
    "Скопійовано з 31 гру 2026",
  );
  expect(yesterdayMealsOf(log, "snack")).toEqual([]);
});
