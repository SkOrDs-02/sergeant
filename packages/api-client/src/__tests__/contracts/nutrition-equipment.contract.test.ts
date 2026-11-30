// Contract (без pact): кухонна техніка в запитах і відповідях Їжі (спека
// nutrition-kitchen-equipment). Pact-файл навмисно не чіпаємо: інтеракції
// потребують provider-станів зі стабом LLM, а поле адитивне й необов'язкове.
// Тест фіксує форму відповіді З полем і БЕЗ нього та те, що тіло запиту
// з `equipment` доходить без змін.
import { describe, expect, it } from "vitest";

import { createHttpClient } from "../../httpClient";
import {
  createNutritionEndpoints,
  type NutritionDayPlanResponse,
  type NutritionEquipmentInput,
  type NutritionRecipeEquipmentInput,
  type NutritionRecipesResponse,
  type NutritionWeekPlanResponse,
} from "../../endpoints/nutrition";

function setup(payload: unknown) {
  const sent: { url: string; body: unknown }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  const http = createHttpClient({ baseUrl: "http://x.test", fetchImpl });
  return { nutrition: createNutritionEndpoints(http), sent };
}

const macros = { kcal: 310, protein_g: 21, fat_g: 23, carbs_g: 3 };

describe("contract @ nutrition equipment", () => {
  it("recommend-recipes: рецепт з equipment і без", async () => {
    const payload: NutritionRecipesResponse = {
      recipes: [
        {
          title: "Курка",
          timeMinutes: 20,
          servings: 2,
          ingredients: ["курка"],
          steps: ["Готуй"],
          tips: [],
          macros,
          equipment: {
            id: "airfryer",
            label: null,
            mode: "Грильовані овочі",
            temperatureC: 180,
            minutes: 15,
            missing: false,
          },
        },
        {
          title: "Салат",
          timeMinutes: 5,
          servings: 1,
          ingredients: [],
          steps: [],
          tips: [],
          macros,
          equipment: null,
        },
        {
          title: "Старий формат",
          timeMinutes: null,
          servings: null,
          ingredients: [],
          steps: [],
          tips: [],
          macros,
        },
      ],
      rawText: null,
    };
    const { nutrition, sent } = setup(payload);
    const equipment: NutritionRecipeEquipmentInput = {
      owned: ["airfryer"],
      custom: ["Казан"],
      preferred: "airfryer",
    };
    const out = await nutrition.recommendRecipes({
      preferences: { equipment },
    });
    expect(sent[0]!.body).toEqual({ preferences: { equipment } });
    expect(out.recipes[0]!.equipment?.missing).toBe(false);
    expect(out.recipes[0]!.equipment?.temperatureC).toBe(180);
    expect(out.recipes[1]!.equipment).toBeNull();
    expect(out.recipes[2]!.equipment).toBeUndefined();
  });

  it("day-plan: страва з equipment і без", async () => {
    const meal = {
      type: "dinner" as const,
      label: "Вечеря",
      name: "Запіканка",
      description: "",
      ingredients: [],
      kcal: 500,
      protein_g: 30,
      fat_g: 20,
      carbs_g: 40,
    };
    const payload: NutritionDayPlanResponse = {
      plan: {
        meals: [
          { ...meal, equipment: { id: "oven", label: null, missing: false } },
          { ...meal, equipment: null },
          meal,
        ],
        totalKcal: 1500,
        totalProtein_g: 90,
        totalFat_g: 60,
        totalCarbs_g: 120,
        note: "",
      },
      rawText: null,
    };
    const { nutrition, sent } = setup(payload);
    const equipment: NutritionEquipmentInput = { owned: ["oven"], custom: [] };
    const out = await nutrition.dayPlan({ equipment });
    expect(sent[0]!.body).toEqual({ equipment });
    expect(out.plan.meals[0]!.equipment).toEqual({
      id: "oven",
      label: null,
      missing: false,
    });
    expect(out.plan.meals[1]!.equipment).toBeNull();
    expect(out.plan.meals[2]!.equipment).toBeUndefined();
  });

  it("week-plan: mealEquipment паралельний meals, і без нього", async () => {
    const payload: NutritionWeekPlanResponse = {
      plan: {
        days: [
          {
            label: "Пн",
            note: "",
            meals: ["сніданок - омлет", "обід - плов"],
            mealEquipment: [
              { id: "microwave", label: null, missing: false },
              { id: "other", label: "Казан", missing: false },
            ],
          },
          { label: "Вт", note: "", meals: ["сніданок - омлет"] },
        ],
        shoppingList: [],
      },
      rawText: null,
    };
    const { nutrition, sent } = setup(payload);
    const equipment: NutritionEquipmentInput = {
      owned: ["microwave"],
      custom: ["Казан"],
    };
    const out = await nutrition.weekPlan({ equipment });
    expect(sent[0]!.body).toEqual({ equipment });
    const day = out.plan.days[0]!;
    expect(day.mealEquipment).toHaveLength(day.meals.length);
    expect(out.plan.days[1]!.mealEquipment).toBeUndefined();
  });
});
