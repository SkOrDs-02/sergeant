// @vitest-environment jsdom
/** Status: Active */
import { afterEach, describe, expect, it } from "vitest";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
  getCachedNutritionSqliteState,
} from "../../../modules/nutrition/lib/sqliteReader";
import { handleQueryNutritionAction } from "./queryNutritionActions";
import type { ChatAction } from "./types";

afterEach(() => clearNutritionSqliteCache());

function call(action: ChatAction): string {
  const result = handleQueryNutritionAction(action);
  if (typeof result !== "string") throw new Error("Expected a query result");
  return result;
}

describe("query_pantry читає місця з кешу SQLite", () => {
  it("розрізняє один продукт у різних місцях і фільтрує за назвою та місцем", () => {
    __setNutritionSqliteCacheForTests({
      pantries: [
        {
          id: "fridge",
          name: "Холодильник",
          text: "",
          items: [{ name: "Молоко", qty: 1, unit: "л", notes: null }],
        },
        {
          id: "freezer",
          name: "Морозилка",
          text: "",
          items: [
            { name: "Молоко", qty: 500, unit: "мл", notes: null },
            { name: "Ягоди", qty: 350, unit: "г", notes: null },
          ],
        },
      ],
    });

    expect(call({ name: "query_pantry", input: { query: " МОЛОКО " } })).toBe(
      "У коморі 2 поз.: Молоко 1 л [Холодильник]; Молоко 500 мл [Морозилка]",
    );
    expect(
      call({
        name: "query_pantry",
        input: { query: " МОЛОКО ", place: " freezer " },
      }),
    ).toBe("У коморі 1 поз.: Молоко 500 мл [Морозилка]");
  });

  it("розрізняє порожнє місце, відсутній продукт і невідоме місце", () => {
    __setNutritionSqliteCacheForTests({
      pantries: [{ id: "shelf", name: "Полиця", text: "", items: [] }],
    });
    expect(call({ name: "query_pantry", input: {} })).toBe("Комора порожня.");
    for (const input of [{ place: "shelf" }, { query: "груша" }]) {
      expect(call({ name: "query_pantry", input })).toBe(
        "У коморі за цим запитом нічого немає.",
      );
    }
    expect(call({ name: "query_pantry", input: { place: "garage" } })).toBe(
      'Місце "garage" не знайдено в коморі. Доступні: shelf.',
    );
  });

  it("показує нуль та кількість без одиниці й не вигадує кількість для старих рядків", () => {
    __setNutritionSqliteCacheForTests({
      pantries: [
        {
          id: "shelf",
          name: "Полиця",
          text: "",
          items: [
            { name: "Рис", qty: 0, unit: "г", notes: null },
            { name: "Сіль", qty: null, unit: null, notes: null },
            { name: "Хліб", qty: 2, unit: null, notes: null },
          ],
        },
      ],
    });
    expect(call({ name: "query_pantry", input: {} })).toBe(
      "У коморі 3 поз.: Рис 0 г [Полиця]; Сіль [Полиця]; Хліб 2 [Полиця]",
    );
  });

  it("обмежує видиму розбивку, зберігаючи загальну кількість позицій", () => {
    const pantries = [
      {
        id: "shelf",
        name: "Полиця",
        text: "",
        items: Array.from({ length: 61 }, (_, i) => ({
          name: `Запас ${i + 1}`,
          qty: 1,
          unit: "шт",
          notes: null,
        })),
      },
    ];
    __setNutritionSqliteCacheForTests({ pantries });

    const out = call({ name: "query_pantry", input: {} });
    expect(out).toContain("У коморі 61 поз. (показано 60 з 61)");
    expect(out.match(/\[Полиця\]/g)).toHaveLength(60);
    expect(out).toContain("Запас 60 1 шт [Полиця]");
    expect(out).not.toContain("Запас 61");
    expect(getCachedNutritionSqliteState().pantries).toEqual(pantries);
  });
});

describe("query_shopping_list читає список з кешу SQLite", () => {
  it("розрізняє кількість усіх позицій і залишок покупок, зберігаючи позначки", () => {
    const shoppingList = {
      categories: [
        {
          name: "Овочі",
          items: [
            {
              id: "carrots",
              name: "Морква",
              quantity: "2 кг",
              note: "",
              checked: true,
            },
            {
              id: "onions",
              name: "Цибуля",
              quantity: "",
              note: "",
              checked: false,
            },
          ],
        },
        {
          name: "Молочні",
          items: [
            {
              id: "milk",
              name: "Молоко",
              quantity: "1 л",
              note: "",
              checked: false,
            },
          ],
        },
      ],
    };
    __setNutritionSqliteCacheForTests({ shoppingList });
    const out = call({ name: "query_shopping_list", input: {} });
    expect(out).toContain("Список покупок: 3 поз., лишилось купити 2.");
    expect(out).toContain("[✓] Морква (2 кг)");
    expect(out).toContain("Цибуля");
    expect(out).not.toContain("Цибуля (");
    expect(out).toContain("Молоко (1 л)");
    expect(getCachedNutritionSqliteState().shoppingList).toEqual(shoppingList);
  });

  it("повідомляє про порожній список без запису покупок", () => {
    clearNutritionSqliteCache();
    expect(call({ name: "query_shopping_list", input: {} })).toBe(
      "Список покупок порожній.",
    );
  });
});
