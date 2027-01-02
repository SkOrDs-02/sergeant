/**
 * Last validated: 2026-11-18
 * Status: Active
 */
import { describe, expect, it } from "vitest";
import type { Meal, NutritionLog } from "@sergeant/nutrition-domain";
import { lastFoodPortion } from "./lastFoodPortion";

function meal(over: Partial<Meal>): Meal {
  return {
    id: over.id ?? "m",
    name: "Банан",
    time: "12:00",
    mealType: "lunch",
    label: "Обід",
    macros: { kcal: 100, protein_g: 1, fat_g: 0, carbs_g: 23 },
    source: "manual",
    macroSource: "productDb",
    amount_g: 100,
    foodId: "gen_banan",
    ...over,
  };
}

const TODAY = "2026-11-18";

describe("lastFoodPortion", () => {
  it("бере вагу найсвіжішого запису того самого продукту", () => {
    const log: NutritionLog = {
      "2026-11-10": { meals: [meal({ id: "a", amount_g: 150 })] },
      "2026-11-15": {
        meals: [
          meal({ id: "b", amount_g: 90, time: "08:00" }),
          meal({ id: "c", amount_g: 120, time: "19:40" }),
          meal({ id: "d", amount_g: 300, foodId: "gen_other", time: "21:00" }),
        ],
      },
    };
    expect(lastFoodPortion(log, "gen_banan", TODAY)).toEqual({
      grams: 120,
      date: "2026-11-15",
    });
  });

  it("немає запису з цим продуктом або з вагою: null", () => {
    const log: NutritionLog = {
      "2026-11-15": {
        meals: [
          meal({ id: "a", foodId: "gen_other" }),
          meal({ id: "b", amount_g: null }),
          meal({ id: "c", amount_g: 0 }),
        ],
      },
    };
    expect(lastFoodPortion(log, "gen_banan", TODAY)).toBeNull();
    expect(lastFoodPortion({}, "gen_banan", TODAY)).toBeNull();
    expect(lastFoodPortion(log, "", TODAY)).toBeNull();
  });

  it("майбутні дні (план, а не зʼїдене) не рахуються", () => {
    const log: NutritionLog = {
      "2026-11-12": { meals: [meal({ id: "a", amount_g: 80 })] },
      "2026-11-20": { meals: [meal({ id: "b", amount_g: 500 })] },
    };
    expect(lastFoodPortion(log, "gen_banan", TODAY)).toEqual({
      grams: 80,
      date: "2026-11-12",
    });
  });

  it("обирає новіший день, а за однакового часу останній рядок", () => {
    const log: NutritionLog = {
      "2026-11-17": { meals: [meal({ amount_g: 85, time: "23:59" })] },
      "2026-11-18": {
        meals: [
          meal({ id: "a", amount_g: 120, time: "08:00" }),
          meal({ id: "b", amount_g: 142.5, time: "08:00" }),
          meal({ id: "c", amount_g: 290, time: "07:00" }),
          meal({ id: "d", amount_g: Number.POSITIVE_INFINITY, time: "12:00" }),
          meal({ id: "e", amount_g: -15, time: "12:01" }),
        ],
      },
      "2026-11-16": { meals: [meal({ amount_g: 75, time: "23:59" })] },
    };
    expect(lastFoodPortion(log, " gen_banan ", TODAY)).toEqual({
      grams: 142.5,
      date: TODAY,
    });
  });

  it("повертає null, коли журнал ще не завантажився", () => {
    expect(lastFoodPortion(undefined, "gen_banan", TODAY)).toBeNull();
  });

  it("пропускає неповні рядки старого журналу і бере вагу запису без часу", () => {
    const restoredLog = {
      "": { meals: [meal({ amount_g: 300 })] },
      "2026-11-16": null,
      "2026-11-17": {},
      "2026-11-18": {
        meals: [
          null,
          meal({ time: "", amount_g: 125 }),
          meal({ foodId: null, amount_g: 250 }),
        ],
      },
    } as unknown as NutritionLog;
    expect(lastFoodPortion(restoredLog, "gen_banan", TODAY)).toEqual({
      grams: 125,
      date: TODAY,
    });
    expect(
      lastFoodPortion(restoredLog, null as unknown as string, TODAY),
    ).toBeNull();
  });
});
