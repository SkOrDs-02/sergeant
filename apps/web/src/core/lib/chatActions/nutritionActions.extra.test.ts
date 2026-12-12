// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";

const mem = vi.hoisted(() => ({
  log: {} as Record<string, { meals: unknown[] }>,
  pantries: null as unknown,
  shopping: null as unknown,
  blocked: false,
}));
const eventSpy = vi.hoisted(() => vi.fn());

vi.mock("../../../modules/nutrition/lib/nutritionStorage", async () => {
  const domain = await import("@sergeant/nutrition-domain");
  return {
    loadNutritionLog: vi.fn(() => domain.normalizeNutritionLog(mem.log)),
    persistNutritionLog: vi.fn((next: unknown) => {
      if (mem.blocked) return false;
      mem.log = domain.normalizeNutritionLog(next ?? {}) as typeof mem.log;
      return true;
    }),
    loadPantries: vi.fn(
      () => (mem.pantries as never) ?? [domain.makeDefaultPantry()],
    ),
    persistPantries: vi.fn((_k?: unknown, _a?: unknown, p?: unknown) => {
      if (mem.blocked) return false;
      mem.pantries = p;
      return true;
    }),
    appendNutritionPantryEvent: eventSpy,
  };
});
vi.mock("../../../modules/nutrition/lib/shoppingListStorage", async () => {
  const domain = await import("@sergeant/nutrition-domain");
  return {
    loadShoppingList: vi.fn(() => domain.normalizeShoppingList(mem.shopping)),
    persistShoppingList: vi.fn((list: unknown) => {
      if (mem.blocked) return false;
      mem.shopping = domain.normalizeShoppingList(list);
      return true;
    }),
  };
});

import { handleNutritionAction } from "./nutritionActions";
import { handleQueryNutritionAction } from "./queryNutritionActions";
import type { ChatAction, ChatActionResult } from "./types";

function run(action: ChatAction): { result: string; undo?: () => void } {
  const out: ChatActionResult | undefined = handleNutritionAction(action);
  if (out == null) throw new Error("handler returned undefined");
  return typeof out === "string" ? { result: out } : out;
}
const meals = (d: string) => mem.log[d]?.meals ?? [];
const seedMeal = () => {
  mem.log = {
    "2026-04-22": {
      meals: [
        {
          id: "m1",
          name: "Омлет",
          time: "08:00",
          mealType: "breakfast",
          macros: { kcal: 300, protein_g: 20, fat_g: 20, carbs_g: 5 },
        },
      ],
    },
  };
};

beforeEach(() => {
  mem.log = {};
  mem.pantries = null;
  mem.shopping = null;
  mem.blocked = false;
  vi.clearAllMocks();
});

describe("delete_meal", () => {
  it("видаляє прийом, undo повертає його", () => {
    seedMeal();
    const out = run({
      name: "delete_meal",
      input: { date: "2026-04-22", meal_id: "m1" },
    });
    expect(out.result).toContain("Омлет");
    expect(meals("2026-04-22")).toHaveLength(0);
    out.undo?.();
    out.undo?.();
    expect(meals("2026-04-22")).toHaveLength(1);
  });

  it("error: невідомий id, криво записана дата, порожній id", () => {
    seedMeal();
    expect(
      run({ name: "delete_meal", input: { date: "2026-04-22", meal_id: "x" } })
        .result,
    ).toContain("не знайдено");
    expect(
      run({ name: "delete_meal", input: { date: "вчора", meal_id: "m1" } })
        .result,
    ).toContain("YYYY-MM-DD");
    expect(
      run({ name: "delete_meal", input: { date: "2026-04-22", meal_id: "" } })
        .result,
    ).toContain("meal_id");
    expect(meals("2026-04-22")).toHaveLength(1);
  });

  it("error: сховище не гідровано — не рапортує успіх", () => {
    seedMeal();
    mem.blocked = true;
    const out = run({
      name: "delete_meal",
      input: { date: "2026-04-22", meal_id: "m1" },
    });
    expect(out.result).toContain("ще завантажуються");
  });
});

describe("update_meal", () => {
  it("міняє калорії й назву, undo повертає старе", () => {
    seedMeal();
    const out = run({
      name: "update_meal",
      input: {
        date: "2026-04-22",
        meal_id: "m1",
        kcal: 450,
        name: "Омлет 3 яйця",
      },
    });
    expect(out.result).toContain("450");
    const m = meals("2026-04-22")[0] as {
      name: string;
      macros: { kcal: number };
    };
    expect(m.macros.kcal).toBe(450);
    expect(m.name).toBe("Омлет 3 яйця");
    out.undo?.();
    const back = meals("2026-04-22")[0] as {
      name: string;
      macros: { kcal: number };
    };
    expect(back.macros.kcal).toBe(300);
    expect(back.name).toBe("Омлет");
  });

  it("error: нема полів, негативне число, поганий тип, невідомий id", () => {
    seedMeal();
    const base = { date: "2026-04-22", meal_id: "m1" };
    expect(run({ name: "update_meal", input: base }).result).toContain(
      "Немає змін",
    );
    expect(
      run({ name: "update_meal", input: { ...base, kcal: -1 } }).result,
    ).toContain("має бути");
    expect(
      run({ name: "update_meal", input: { ...base, meal_type: "brunch" } })
        .result,
    ).toContain("має бути");
    expect(
      run({ name: "update_meal", input: { ...base, meal_id: "zz", kcal: 1 } })
        .result,
    ).toContain("не знайдено");
  });
});

describe("add_to_pantry", () => {
  it("додає позицію й пише replenish-подію", () => {
    const out = run({
      name: "add_to_pantry",
      input: { name: "Молоко", qty: 2, unit: "л" },
    });
    expect(out.result).toContain("Молоко");
    expect(eventSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "replenish",
        deltaQty: 2,
        source: "chat_tool",
      }),
    );
  });

  it("доливає до наявної позиції", () => {
    run({
      name: "add_to_pantry",
      input: { name: "Молоко", qty: 1, unit: "л" },
    });
    run({
      name: "add_to_pantry",
      input: { name: "Молоко", qty: 500, unit: "мл" },
    });
    const q = queryText({ name: "query_pantry", input: {} });
    expect(q).toContain("Молоко");
    expect(q).toContain("1,5");
  });

  it("error: порожня назва, qty ≤ 0, невідоме місце, не гідровано", () => {
    expect(
      run({ name: "add_to_pantry", input: { name: " " } }).result,
    ).toContain("назва");
    expect(
      run({ name: "add_to_pantry", input: { name: "Сіль", qty: 0 } }).result,
    ).toContain("додатним");
    expect(
      run({ name: "add_to_pantry", input: { name: "Сіль", place: "garage" } })
        .result,
    ).toContain("не знайдено");
    mem.blocked = true;
    expect(
      run({ name: "add_to_pantry", input: { name: "Сіль" } }).result,
    ).toContain("ще завантажуються");
  });
});

function queryText(action: ChatAction): string {
  const out = handleQueryNutritionAction(action);
  return typeof out === "string" ? out : (out?.result ?? "");
}

describe("shopping list tools", () => {
  beforeEach(() => {
    run({ name: "add_to_shopping_list", input: { name: "Хліб" } });
    run({
      name: "add_to_shopping_list",
      input: { name: "Кава", category: "Напої" },
    });
  });

  it("check_shopping_item: відмічає, ідемпотентно, undo", () => {
    const out = run({ name: "check_shopping_item", input: { name: "хліб" } });
    expect(out.result).toContain("куплен");
    expect(queryText({ name: "query_shopping_list", input: {} })).toContain(
      "[✓] Хліб",
    );
    expect(
      run({ name: "check_shopping_item", input: { name: "Хліб" } }).result,
    ).toContain("уже");
    out.undo?.();
    expect(queryText({ name: "query_shopping_list", input: {} })).not.toContain(
      "[✓]",
    );
  });

  it("check_shopping_item: checked=false знімає позначку", () => {
    run({ name: "check_shopping_item", input: { name: "Хліб" } });
    const out = run({
      name: "check_shopping_item",
      input: { name: "Хліб", checked: false },
    });
    expect(out.result).toContain("повернуто");
  });

  it("remove_shopping_item: прибирає, undo повертає, порожню категорію теж", () => {
    const out = run({ name: "remove_shopping_item", input: { name: "Кава" } });
    expect(queryText({ name: "query_shopping_list", input: {} })).not.toContain(
      "Кава",
    );
    out.undo?.();
    expect(queryText({ name: "query_shopping_list", input: {} })).toContain(
      "Напої: Кава",
    );
  });

  it("error: невідома позиція, порожня назва", () => {
    expect(
      run({ name: "remove_shopping_item", input: { name: "Тапок" } }).result,
    ).toContain("не знайдено");
    expect(
      run({ name: "check_shopping_item", input: { name: "" } }).result,
    ).toContain("назва");
  });
});

describe("query_pantry / query_shopping_list", () => {
  it("порожні стани", () => {
    expect(queryText({ name: "query_pantry", input: {} })).toContain("порожня");
    expect(queryText({ name: "query_shopping_list", input: {} })).toContain(
      "порожній",
    );
  });

  it("фільтр за назвою й помилка на невідоме місце", () => {
    run({
      name: "add_to_pantry",
      input: { name: "Гречка", qty: 1, unit: "кг" },
    });
    run({ name: "add_to_pantry", input: { name: "Рис", qty: 2, unit: "кг" } });
    const q = queryText({ name: "query_pantry", input: { query: "греч" } });
    expect(q).toContain("Гречка");
    expect(q).not.toContain("Рис");
    expect(
      queryText({ name: "query_pantry", input: { place: "garage" } }),
    ).toContain("не знайдено");
  });
});
