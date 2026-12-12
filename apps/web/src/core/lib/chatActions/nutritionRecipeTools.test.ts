// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";

type Macros = Record<"kcal" | "protein_g" | "fat_g" | "carbs_g", number | null>;
interface FakeRecipe {
  id: string;
  title: string;
  servings?: number;
  macros: Partial<Macros>;
}

const mem = vi.hoisted(() => ({
  log: {} as Record<string, { meals: unknown[] }>,
  recipes: [] as FakeRecipe[],
  deleteFails: false,
}));

vi.mock("../../../modules/nutrition/lib/nutritionStorage", async () => {
  const domain = await import("@sergeant/nutrition-domain");
  return {
    loadNutritionLog: vi.fn(() => domain.normalizeNutritionLog(mem.log)),
    persistNutritionLog: vi.fn((next: unknown) => {
      mem.log = domain.normalizeNutritionLog(next ?? {}) as typeof mem.log;
      return true;
    }),
  };
});
vi.mock("../../../modules/nutrition/lib/recipeBook", () => ({
  listSavedRecipes: vi.fn(async () => mem.recipes),
  deleteSavedRecipe: vi.fn(async (id: string) => {
    if (mem.deleteFails) return false;
    mem.recipes = mem.recipes.filter((r) => r.id !== id);
    return true;
  }),
  saveRecipeToBook: vi.fn(async (r: FakeRecipe) => {
    mem.recipes = [...mem.recipes, r];
    return { ok: true, recipe: r };
  }),
  scaleMacros: (m: Partial<Macros>, k: number) => ({
    kcal: m.kcal == null ? null : Math.round(m.kcal * k * 10) / 10,
    protein_g:
      m.protein_g == null ? null : Math.round(m.protein_g * k * 10) / 10,
    fat_g: m.fat_g == null ? null : Math.round(m.fat_g * k * 10) / 10,
    carbs_g: m.carbs_g == null ? null : Math.round(m.carbs_g * k * 10) / 10,
  }),
}));

import { handleAsyncChatAction } from "./serverActions";
import type { ChatAction, ChatActionResult } from "./types";

const borsch = {
  id: "rcp_b1",
  title: "Борщ",
  servings: 4,
  macros: { kcal: 320, protein_g: 12, fat_g: 14, carbs_g: 36 },
};

async function run(
  action: ChatAction,
): Promise<{ result: string; undo?: () => void }> {
  const out: ChatActionResult | undefined = await handleAsyncChatAction(action);
  if (out == null) throw new Error("handler returned undefined");
  return typeof out === "string" ? { result: out } : out;
}

beforeEach(() => {
  mem.log = {};
  mem.recipes = [{ ...borsch }];
  mem.deleteFails = false;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T13:00:00"));
});

describe("query_recipes", () => {
  it("віддає id, порції й КБЖВ на порцію", async () => {
    const { result } = await run({ name: "query_recipes", input: {} });
    expect(result).toContain("Борщ (id:rcp_b1)");
    expect(result).toContain("на порцію 320 ккал");
  });

  it("порожня книга й порожній фільтр кажуть це прямо", async () => {
    expect(
      (await run({ name: "query_recipes", input: { query: "омлет" } })).result,
    ).toContain("немає");
    mem.recipes = [];
    expect((await run({ name: "query_recipes", input: {} })).result).toContain(
      "порожньо",
    );
  });
});

describe("delete_recipe", () => {
  it("видаляє, undo повертає той самий рецепт", async () => {
    const out = await run({
      name: "delete_recipe",
      input: { recipe_id: "rcp_b1" },
    });
    expect(out.result).toContain("видалено");
    expect(mem.recipes).toHaveLength(0);
    out.undo?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(mem.recipes.map((r) => r.id)).toEqual(["rcp_b1"]);
  });

  it("невідомий id і збій видалення не рапортують успіх", async () => {
    const miss = await run({
      name: "delete_recipe",
      input: { recipe_id: "nope" },
    });
    expect(miss.result).toContain("не знайдено");
    mem.deleteFails = true;
    const fail = await run({
      name: "delete_recipe",
      input: { recipe_id: "rcp_b1" },
    });
    expect(fail.result).toContain("НЕ стверджуй");
    expect(fail.undo).toBeUndefined();
  });
});

describe("log_recipe", () => {
  it("записує порції × КБЖВ на порцію, undo прибирає прийом", async () => {
    const out = await run({
      name: "log_recipe",
      input: { recipe_id: "rcp_b1", servings: 2, meal_type: "dinner" },
    });
    expect(out.result).toContain("640 ккал");
    const meals = mem.log["2026-04-22"]?.meals as Array<{
      name: string;
      mealType: string;
      macros: { kcal: number };
    }>;
    expect(meals).toHaveLength(1);
    expect(meals[0]).toMatchObject({
      name: "Борщ",
      mealType: "dinner",
      macros: { kcal: 640 },
    });
    out.undo?.();
    expect(mem.log["2026-04-22"]?.meals ?? []).toHaveLength(0);
  });

  it("відхиляє майбутню дату, криві порції й рецепт без КБЖВ", async () => {
    const future = await run({
      name: "log_recipe",
      input: { recipe_id: "rcp_b1", date: "2026-05-01" },
    });
    expect(future.result).toContain("майбутній");
    const bad = await run({
      name: "log_recipe",
      input: { recipe_id: "rcp_b1", servings: -1 },
    });
    expect(bad.result).toContain("Порцій");
    mem.recipes = [{ id: "r2", title: "Суп", macros: { kcal: null } }];
    const noMacros = await run({
      name: "log_recipe",
      input: { recipe_id: "r2" },
    });
    expect(noMacros.result).toContain("не задано КБЖВ");
    expect(mem.log).toEqual({});
  });
});
