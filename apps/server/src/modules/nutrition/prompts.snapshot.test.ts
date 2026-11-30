/**
 * Знімок промптів Їжі БЕЗ техніки (спека nutrition-kitchen-equipment): рядки
 * system і user мають лишатись байт-у-байт такими, як до фічі. Знімок
 * записано на коді до змін; порожній `equipment` теж не має нічого міняти.
 */
import { describe, expect, it } from "vitest";
import { buildRecommendRecipesPrompt } from "./recommend-recipes.js";
import { buildDayPlanPrompt } from "./day-plan.js";
import { buildWeekPlanPrompt } from "./week-plan.js";

const pantry = [
  { name: "яйця", qty: 10, unit: "шт" },
  { name: "молоко", qty: 1, unit: "л" },
];
const modes = ["prefer", "only", "ignore"] as const;

describe("промпти без техніки не змінились", () => {
  for (const mode of modes) {
    const inputs = {
      recipes: {
        pantry: mode === "ignore" ? undefined : pantry,
        preferences: { goal: "balanced", pantryMode: mode },
      },
      day: {
        pantry: mode === "ignore" ? undefined : pantry,
        pantryMode: mode,
        targets: { kcal: 2000, protein_g: 120, fat_g: 67, carbs_g: 220 },
      },
      week: {
        pantry: mode === "ignore" ? undefined : pantry,
        pantryMode: mode,
        preferences: { goal: "balanced" },
      },
    };
    it(`recipes ${mode}`, () => {
      expect(buildRecommendRecipesPrompt(inputs.recipes)).toMatchSnapshot();
      expect(
        buildRecommendRecipesPrompt({
          ...inputs.recipes,
          preferences: {
            ...inputs.recipes.preferences,
            equipment: { owned: [], custom: [], preferred: "oven" },
          },
        }),
      ).toEqual(buildRecommendRecipesPrompt(inputs.recipes));
    });
    it(`day ${mode}`, () => {
      expect(buildDayPlanPrompt(inputs.day)).toMatchSnapshot();
      expect(
        buildDayPlanPrompt({
          ...inputs.day,
          equipment: { owned: [], custom: [] },
        }),
      ).toEqual(buildDayPlanPrompt(inputs.day));
    });
    it(`week ${mode}`, () => {
      expect(buildWeekPlanPrompt(inputs.week)).toMatchSnapshot();
      expect(
        buildWeekPlanPrompt({
          ...inputs.week,
          equipment: { owned: [], custom: [] },
        }),
      ).toEqual(buildWeekPlanPrompt(inputs.week));
    });
  }
});

describe("денний план: часткова заміна без техніки (знімки поточної поведінки)", () => {
  const base = {
    targets: { kcal: 2000, protein_g: 120, fat_g: 67, carbs_g: 220 },
  };
  it("replaceMeal", () => {
    expect(
      buildDayPlanPrompt({
        ...base,
        regenerateMealType: "lunch",
        replaceMeal: { kcal: 600, protein_g: 40, fat_g: 20, carbs_g: 60 },
      }),
    ).toMatchSnapshot();
  });
  it("regenerateMealType", () => {
    expect(
      buildDayPlanPrompt({ ...base, regenerateMealType: "dinner" }),
    ).toMatchSnapshot();
  });
  it("existingMeals", () => {
    expect(
      buildDayPlanPrompt({
        ...base,
        regenerateMealType: "breakfast",
        existingMeals: ["Омлет", "Гречка з куркою"],
      }),
    ).toMatchSnapshot();
  });
});
