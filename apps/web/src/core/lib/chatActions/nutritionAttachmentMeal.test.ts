import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachmentMeal } from "@sergeant/shared";

const h = vi.hoisted(() => ({ persisted: [] as unknown[], ok: true }));

vi.mock("../../../modules/nutrition/lib/nutritionStorage", async (orig) => ({
  ...(await orig<object>()),
  loadNutritionLog: () => ({}),
  persistNutritionLog: (log: unknown) => {
    h.persisted.push(log);
    return h.ok;
  },
}));

import {
  attachmentMealRows,
  recordAttachmentMeal,
} from "./nutritionAttachmentMeal";

const MEAL: AttachmentMeal = {
  isFood: true,
  notFoodKind: null,
  dishName: "Сніданок",
  confidence: 0.8,
  portion: null,
  ingredients: [],
  items: [
    {
      name: "Омлет",
      gramsApprox: 150,
      confidence: 0.9,
      macros: { kcal: 230, protein_g: 15, fat_g: 17, carbs_g: 2 },
    },
    {
      name: "Хліб",
      gramsApprox: 40,
      confidence: 0.4,
      macros: { kcal: 100, protein_g: 3, fat_g: 1, carbs_g: 19 },
    },
  ],
  macros: { kcal: 330, protein_g: 18, fat_g: 18, carbs_g: 21 },
  questions: [],
};

beforeEach(() => {
  h.persisted = [];
  h.ok = true;
});

describe("attachmentMealRows", () => {
  it("рядок на позицію, оцінка фото", () => {
    const rows = attachmentMealRows(MEAL, "breakfast");
    expect(rows?.meals.map((m) => [m.name, m.mealType, m.macroSource])).toEqual(
      [
        ["Омлет", "breakfast", "photoAI"],
        ["Хліб", "breakfast", "photoAI"],
      ],
    );
  });

  it("не їжа: записувати нічого", () => {
    expect(
      attachmentMealRows({ ...MEAL, isFood: false }, undefined),
    ).toBeNull();
  });
});

describe("recordAttachmentMeal", () => {
  it("пише всі рядки одним записом журналу", () => {
    const res = recordAttachmentMeal(MEAL, "lunch");
    expect(res).toMatchObject({ rows: 2, mealType: "lunch" });
    expect(h.persisted).toHaveLength(1);
    const day = Object.values(
      h.persisted[0] as Record<string, { meals: unknown[] }>,
    )[0]!;
    expect(day.meals).toHaveLength(2);
  });

  it("журнал ще не завантажився: помилка, а не успіх", () => {
    h.ok = false;
    expect(() => recordAttachmentMeal(MEAL, "lunch")).toThrow();
  });
});
