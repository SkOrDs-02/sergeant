// @vitest-environment jsdom
// Status: Active
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Meal } from "@sergeant/nutrition-domain";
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

function meal(
  name: string,
  kcal: number | null,
  protein: number | null = 0,
  fat: number | null = 0,
  carbs: number | null = 0,
): Meal {
  return {
    id: `m_${name}`,
    name,
    macros: { kcal, protein_g: protein, fat_g: fat, carbs_g: carbs },
    time: "08:00",
    mealType: "breakfast",
    label: "Сніданок",
    source: "manual",
    macroSource: "manual",
    amount_g: null,
    foodId: null,
  };
}

/** Seed the canonical nutrition SQLite warm cache (readLog reads it). */
function seedLog(
  byDay: Record<string, Meal[]>,
  waterLog: Record<string, number> = {},
): void {
  __setNutritionSqliteCacheForTests({
    log: Object.fromEntries(
      Object.entries(byDay).map(([day, meals]) => [day, { meals }]),
    ),
    waterLog,
  });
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

  it("error: no meals in window", () => {
    seedLog({ "2026-01-01": [meal("Старе", 500)] });
    const out = call({ name: "query_nutrition", input: { period_days: 7 } });
    expect(out).toContain("не знайдено");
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

  it("limits visible rows, keeping inclusive totals and rendering absent macros as zero", () => {
    seedLog({
      "2026-04-19": [meal("Перед періодом", 900)],
      "2026-04-20": [meal("На початку", 200, 10, 3, 20)],
      "2026-04-21": [meal("У середині", 300, 15, 7, 25)],
      "2026-04-22": [meal("", null, null, null, null)],
      "2026-04-23": [meal("Після періоду", 800)],
    });

    const out = call({
      name: "query_nutrition",
      input: { date_from: "2026-04-20", date_to: "2026-04-22", limit: 1 },
    });

    expect(out).toContain(
      ": 3, разом 500 ккал (Б 25г · Ж 10г · В 45г) (показано 1 з 3):",
    );
    expect(out).toMatch(/2026-04-22 · Без назви · 0 ккал$/);
    expect(out).not.toMatch(
      /На початку|У середині|Перед періодом|Після періоду/,
    );
  });

  it("includes only the seven latest positive water totals in the meal window", () => {
    seedLog(
      { "2026-04-22": [meal("Каша", 400)] },
      {
        "2026-04-14": 114,
        "2026-04-23": 999,
        "2026-04-22": 1250,
        "2026-04-21": 0,
        "2026-04-20": 120,
        "2026-04-19": 119,
        "2026-04-18": 118,
        "2026-04-17": 117,
        "2026-04-16": 116,
        "2026-04-15": 115,
        "2026-04-13": 113,
      },
    );

    const out = call({
      name: "query_nutrition",
      input: { date_from: "2026-04-14", date_to: "2026-04-22" },
    });

    expect(out.split(". Вода: ")[1]).toBe(
      "2026-04-22 1 250 мл; 2026-04-20 120 мл; 2026-04-19 119 мл; " +
        "2026-04-18 118 мл; 2026-04-17 117 мл; 2026-04-16 116 мл; 2026-04-15 115 мл.",
    );
  });

  it("includes water when the normalized name filter matches no meals", () => {
    seedLog(
      { "2026-04-22": [meal("Каша", 400)] },
      { "2026-04-22": 480, "2026-04-21": 750 },
    );

    const out = call({
      name: "query_nutrition",
      input: { query: "  РИС  ", period_days: 1 },
    });

    expect(out).toMatch(
      /^Прийомів їжі \(рис\) за .+ не знайдено\. Вода: 2026-04-22 480 мл\.$/,
    );
  });
});

// ---------------------------------------------------------------------------
// nutrition_averages
// ---------------------------------------------------------------------------
describe("nutrition_averages", () => {
  it.each([
    { latestKcal: 650, direction: "спадає" },
    { latestKcal: 800, direction: "стабільно" },
  ])(
    "shows ${direction} for the chronologically sorted halves",
    ({ latestKcal, direction }) => {
      seedLog({
        "2026-04-22": [meal("Новий день", latestKcal)],
        "2026-04-19": [meal("Перед періодом", 999)],
        "2026-04-21": [meal("Без калорій", null, null, null, null)],
        "2026-04-20": [meal("Перший день", 800)],
        "2026-04-23": [meal("Після періоду", 999)],
      });

      const out = call({
        name: "nutrition_averages",
        input: { date_from: "2026-04-20", date_to: "2026-04-22" },
      });

      expect(out).toContain("2 днів із записами");
      expect(out).toContain(`Калорії: ${(800 + latestKcal) / 2} ккал/день`);
      expect(out).toContain(
        `Тренд калорій: ${direction} (800 → ${latestKcal} ккал/день)`,
      );
    },
  );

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
describe("handleQueryNutritionAction router", () => {
  it("returns undefined for non-nutrition-query actions", () => {
    const out = handleQueryNutritionAction({
      name: "query_transactions",
      input: { query: "АТБ" },
    } as ChatAction);
    expect(out).toBeUndefined();
  });
});
