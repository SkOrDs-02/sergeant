// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";

const mem = vi.hoisted(() => ({
  water: {} as Record<string, number>,
  blocked: false,
}));

vi.mock("../../../modules/nutrition/lib/waterStorage", () => ({
  loadWaterLog: vi.fn(() => ({ ...mem.water })),
  saveWaterLog: vi.fn((log: Record<string, number>) => {
    if (mem.blocked) return false;
    mem.water = { ...log };
    return true;
  }),
}));

import { handleNutritionAction } from "./nutritionActions";
import { handleQueryNutritionAction } from "./queryNutritionActions";

function water(amount_ml: number, date = "2026-04-22") {
  const out = handleNutritionAction({
    name: "log_water",
    input: { amount_ml, date },
  });
  if (out == null) throw new Error("handler returned undefined");
  return typeof out === "string" ? { result: out } : out;
}

beforeEach(() => {
  mem.water = {};
  mem.blocked = false;
});

describe("log_water: зменшення й скидання", () => {
  it("відʼємне значення зменшує день, undo повертає знятий обсяг", () => {
    mem.water = { "2026-04-22": 1500 };
    const out = water(-500);
    expect(out.result).toContain("Зменшено воду на 500");
    expect(mem.water["2026-04-22"]).toBe(1000);
    out.undo?.();
    expect(mem.water["2026-04-22"]).toBe(1500);
  });

  it("більше за суму дня скидає до нуля й прибирає ключ; undo повертає лише знятий обсяг", () => {
    mem.water = { "2026-04-22": 750, "2026-04-21": 300 };
    const out = water(-100_000);
    expect(out.result).toContain("Зменшено воду на 750");
    expect(mem.water).toEqual({ "2026-04-21": 300 });
    out.undo?.();
    expect(mem.water["2026-04-22"]).toBe(750);
  });

  it("порожній день не зменшується й не рапортує успіх", () => {
    const out = water(-250);
    expect(out.result).toContain("зменшувати нічого");
    expect("undo" in out).toBe(false);
    expect(mem.water).toEqual({});
  });

  it("нуль лишається помилкою; додавання не змінилось", () => {
    expect(water(0).result).toContain("Некоректна");
    expect(water(250).result).toContain("Додано 250");
  });

  it("запис відхилено до гідратації: не рапортує зменшення", () => {
    mem.water = { "2026-04-22": 500 };
    mem.blocked = true;
    expect(water(-200).result).toContain("завантажу");
    expect(mem.water["2026-04-22"]).toBe(500);
  });
});

describe("query_nutrition: вода дня для скидання", () => {
  it("додає суми води за період навіть без прийомів", () => {
    mem.water = { "2026-04-22": 1500 };
    const out = handleQueryNutritionAction({
      name: "query_nutrition",
      input: { date_from: "2026-04-22", date_to: "2026-04-22" },
    });
    const text = typeof out === "string" ? out : out?.result;
    expect(text).toContain("не знайдено");
    expect(text).toMatch(/Вода: 2026-04-22 1\s500 мл/);
  });
});
