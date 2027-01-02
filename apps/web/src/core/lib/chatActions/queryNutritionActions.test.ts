// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { handleQueryNutritionAction } from "./queryNutritionActions";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../../../modules/nutrition/lib/sqliteReader";
import type { ChatAction } from "./types";

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T12:00:00"));
});
afterEach(() => {
  localStorage.clear();
  clearNutritionSqliteCache();
  vi.useRealTimers();
});

function call(action: ChatAction): string {
  const out = handleQueryNutritionAction(action);
  if (out == null) {
    throw new Error(`handler returned ${typeof out}, expected string|object`);
  }
  return typeof out === "string" ? out : out.result;
}

function meal(name: string, kcal: number, protein = 0, fat = 0, carbs = 0) {
  return {
    id: `m_${name}`,
    name,
    macros: { kcal, protein_g: protein, fat_g: fat, carbs_g: carbs },
    addedAt: "2026-04-22T08:00:00.000Z",
  };
}

/** Seed the canonical nutrition SQLite warm cache (readLog reads it). */
function seedLog(byDay: Record<string, ReturnType<typeof meal>[]>): void {
  const log: Record<string, { meals: ReturnType<typeof meal>[] }> = {};
  for (const [day, meals] of Object.entries(byDay)) {
    log[day] = { meals };
  }
  __setNutritionSqliteCacheForTests({
    log,
  } as unknown as Parameters<typeof __setNutritionSqliteCacheForTests>[0]);
}

// ---------------------------------------------------------------------------
// query_nutrition
// ---------------------------------------------------------------------------
describe("query_nutrition", () => {
  it("happy: lists meals in the default 7-day window with totals", () => {
    seedLog({
      "2026-04-22": [meal("Вівсянка", 350, 12), meal("Курка з рисом", 600, 45)],
      "2026-04-20": [meal("Салат", 200, 5)],
      // outside default 7-day window from 2026-04-22 (cutoff 2026-04-16):
      "2026-04-10": [meal("Старе", 999)],
    });
    const out = call({ name: "query_nutrition", input: {} });
    expect(out).toContain("Прийомів за");
    expect(out).toContain("3"); // 3 meals in window
    expect(out).toContain("1 150"); // 350+600+200
    expect(out).not.toContain("Старе");
  });

  it("happy: filters by product name", () => {
    seedLog({
      "2026-04-22": [meal("Курка з рисом", 600), meal("Вівсянка", 350)],
      "2026-04-21": [meal("Курка гриль", 400)],
    });
    const out = call({
      name: "query_nutrition",
      input: { query: "курка" },
    });
    expect(out).toContain("Курка з рисом");
    expect(out).toContain("Курка гриль");
    expect(out).not.toContain("Вівсянка");
  });

  it("happy: explicit date range", () => {
    seedLog({
      "2026-03-15": [meal("Березень", 500)],
      "2026-04-22": [meal("Квітень", 600)],
    });
    const out = call({
      name: "query_nutrition",
      input: { date_from: "2026-03-01", date_to: "2026-03-31" },
    });
    expect(out).toContain("Березень");
    expect(out).not.toContain("Квітень");
  });

  it("finds the meals in a three-day period ending on a past date", () => {
    seedLog({
      "2026-04-09": [meal("Сирники", 450)],
      "2026-04-10": [meal("Борщ", 300)],
      "2026-04-11": [meal("Гречка", 250)],
      "2026-04-12": [meal("Омлет", 200)],
      "2026-04-13": [meal("Паста", 500)],
    });
    const out = call({
      name: "query_nutrition",
      input: { date_to: "2026-04-12", period_days: 3 },
    });

    expect(out).toContain("Прийомів за 10–12 кві: 3, разом 750 ккал");
    expect(out).toContain("Борщ");
    expect(out).toContain("Гречка");
    expect(out).toContain("Омлет");
    expect(out).not.toMatch(/Сирники|Паста/);
  });

  it("rejects an end date that does not exist instead of reporting a nearby meal", () => {
    seedLog({ "2026-02-28": [meal("Борщ", 300)] });
    const out = call({
      name: "query_nutrition",
      input: { date_to: "2026-02-31", period_days: 7 },
    });

    expect(out).toContain("Некоректна дата");
    expect(out).not.toContain("Борщ");
  });

  it("accepts February 29 in a leap year", () => {
    seedLog({ "2024-02-29": [meal("Омлет", 200)] });
    const out = call({
      name: "query_nutrition",
      input: { date_from: "2024-02-29", date_to: "2024-02-29" },
    });

    expect(out).toContain("Омлет · 200 ккал");
  });

  it("error: no meals in window", () => {
    seedLog({ "2026-01-01": [meal("Старе", 500)] });
    const out = call({ name: "query_nutrition", input: { period_days: 7 } });
    expect(out).toContain("не знайдено");
  });

  it("повертає воду за період без прийомів, лише за сім останніх днів із записом", () => {
    __setNutritionSqliteCacheForTests({
      waterLog: {
        "2026-04-13": 200,
        "2026-04-14": 300,
        "2026-04-15": 400,
        "2026-04-16": 450,
        "2026-04-17": 500,
        "2026-04-18": 550,
        "2026-04-19": 600,
        "2026-04-20": 650,
        "2026-04-21": 700,
        "2026-04-22": 0,
      },
    });

    const result = call({
      name: "query_nutrition",
      input: { date_from: "2026-04-14", date_to: "2026-04-22" },
    });

    expect(result).toContain("не знайдено. Вода: 2026-04-21 700 мл");
    expect(result).toContain("2026-04-15 400 мл.");
    expect(result).not.toMatch(/2026-04-(?:13|14|22) \d+ мл/);
  });

  it("обмежує деталізацію прийомів зі збереженням повного підсумку", () => {
    seedLog({
      "2026-04-22": [meal("Сьогоднішній сніданок", 350)],
      "2026-04-21": [meal("Вчорашня вечеря", 250)],
    });
    const result = call({ name: "query_nutrition", input: { limit: 1 } });

    expect(result).toContain("разом 600 ккал");
    expect(result).toContain("показано 1 з 2");
    expect(result).toContain("Сьогоднішній сніданок");
    expect(result).not.toContain("Вчорашня вечеря");
  });

  it("shape: result is a non-empty string", () => {
    seedLog({ "2026-04-22": [meal("Вівсянка", 350)] });
    const out = call({
      name: "query_nutrition",
      input: { period_days: 365 },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// nutrition_averages
// ---------------------------------------------------------------------------
describe("nutrition_averages", () => {
  it.each([
    [500, "стабільно"],
    [400, "спадає"],
  ])("показує тренд за двома днями з калорійністю 500 і %s", (kcal, trend) => {
    seedLog({
      "2026-04-22": [meal("Пізніший прийом", kcal)],
      "2026-04-21": [meal("Раніший прийом", 500)],
    });

    const result = call({ name: "nutrition_averages", input: {} });

    expect(result).toContain(
      `Тренд калорій: ${trend} (500 → ${kcal} ккал/день)`,
    );
  });

  it("happy: averages kcal/macros over days with records", () => {
    seedLog({
      "2026-04-22": [meal("День1", 2000, 100, 60, 200)],
      "2026-04-21": [meal("День2", 1000, 50, 30, 100)],
    });
    const out = call({
      name: "nutrition_averages",
      input: { period_days: 7 },
    });
    expect(out).toContain("Середнє харчування");
    expect(out).toContain("1 500 ккал/день"); // (2000+1000)/2
    expect(out).toMatch(/Тренд калорій/);
  });

  it("happy: ignores empty days in the average", () => {
    seedLog({
      "2026-04-22": [meal("День1", 2000)],
      // a logged-but-zero-kcal day should not drag the average down
      "2026-04-21": [meal("Вода", 0)],
    });
    const out = call({
      name: "nutrition_averages",
      input: { period_days: 7 },
    });
    expect(out).toContain("2 000 ккал/день");
    expect(out).toContain("1 день");
  });

  it("averages the week ending on a past date if only the end is given", () => {
    seedLog({
      "2026-04-05": [meal("Плов", 900)],
      "2026-04-06": [meal("Борщ", 300)],
      "2026-04-12": [meal("Юшка", 200)],
      "2026-04-13": [meal("Паста", 800)],
    });
    const out = call({
      name: "nutrition_averages",
      input: { date_to: "2026-04-12" },
    });

    expect(out).toContain(
      "Середнє харчування за 6–12 кві (2 днів із записами)",
    );
    expect(out).toContain("Калорії: 250 ккал/день");
    expect(out).toContain("Тренд калорій: спадає (300 → 200 ккал/день)");
  });

  it("rejects a start date that does not exist instead of averaging March meals", () => {
    seedLog({ "2026-03-01": [meal("Плов", 900)] });
    const out = call({
      name: "nutrition_averages",
      input: { date_from: "2026-02-31", date_to: "2026-03-02" },
    });

    expect(out).toContain("Некоректна дата");
    expect(out).not.toContain("900 ккал/день");
  });

  it("error: no records in window", () => {
    seedLog({ "2026-01-01": [meal("Старе", 500)] });
    const out = call({
      name: "nutrition_averages",
      input: { period_days: 7 },
    });
    expect(out).toContain("Немає записів");
  });

  it("shape: result is a non-empty string", () => {
    seedLog({ "2026-04-22": [meal("День1", 1800)] });
    const out = call({
      name: "nutrition_averages",
      input: { period_days: 30 },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// router
// ---------------------------------------------------------------------------
describe("query_pantry", () => {
  it("обмежує відповідь після фільтрації за місцем і назвою", () => {
    const goods = Array.from({ length: 61 }, (_, index) => ({
      id: `rice-${index}`,
      name: `Рис ${String(index + 1).padStart(2, "0")}`,
      qty: index === 0 ? null : 200,
      unit: index === 0 ? null : "г",
      notes: null,
    }));
    __setNutritionSqliteCacheForTests({
      pantries: [
        { id: "home", name: "Комора", items: goods, text: "" },
        {
          id: "office",
          name: "Офіс",
          items: [
            {
              id: "office-rice",
              name: "Рис офісний",
              qty: 100,
              unit: "г",
              notes: null,
            },
          ],
          text: "",
        },
      ],
    });

    const result = call({
      name: "query_pantry",
      input: { query: "  РИС ", place: " home " },
    });

    expect(result).toContain("61 поз. (показано 60 з 61)");
    expect(result).toContain("Рис 01 [Комора]");
    expect(result).toContain("Рис 60 200 г [Комора]");
    expect(result).not.toContain("Рис 61");
    expect(result).not.toContain("Рис офісний");
  });

  it("відрізняє порожній запит результатів від порожньої комори", () => {
    expect(call({ name: "query_pantry", input: {} })).toBe("Комора порожня.");
    expect(
      call({ name: "query_pantry", input: { place: "home", query: "Рис" } }),
    ).toBe("У коморі за цим запитом нічого немає.");
  });
});

describe("query_shopping_list", () => {
  it("показує всі позиції, а до залишку враховує лише невідмічені", () => {
    __setNutritionSqliteCacheForTests({
      shoppingList: {
        categories: [
          {
            name: "Крупи та макарони",
            items: [
              {
                id: "rice",
                name: "Рис",
                quantity: "1 кг",
                note: "",
                checked: true,
              },
              {
                id: "pasta",
                name: "Макарони",
                quantity: "",
                note: "",
                checked: false,
              },
            ],
          },
        ],
      },
    });

    const result = call({ name: "query_shopping_list", input: {} });

    expect(result).toContain("2 поз., лишилось купити 1.");
    expect(result).toContain("[✓] Рис (1 кг)");
    expect(result).toContain("Макарони");
    expect(result).not.toContain("[✓] Макарони");
  });
});

describe("handleQueryNutritionAction router", () => {
  it("returns undefined for non-nutrition-query actions", () => {
    const out = handleQueryNutritionAction({
      name: "query_transactions",
      input: { query: "АТБ" },
    } as ChatAction);
    expect(out).toBeUndefined();
  });
});
