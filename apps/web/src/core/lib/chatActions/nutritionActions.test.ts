// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// The nutrition chat-action mutators must write through the module's canonical
// storage wrappers (so AI writes land in the SQLite-backed source of truth and
// stay visible in the module UI), NOT raw `lsSet`. We mock all three storage
// modules with an in-memory store: a regression back to `lsSet` would leave
// `mem` untouched and fail these assertions.
const mem = vi.hoisted(() => ({
  log: {} as Record<string, { meals: unknown[] }>,
  prefs: {} as Record<string, unknown>,
  pantries: null as Array<{
    id: string;
    name: string;
    items: Array<{ name: string; qty?: number | null; unit?: string | null }>;
  }> | null,
  active: "home",
  water: {} as Record<string, number>,
  shopping: null as unknown,
  /** data-04: Їжа ще не гідратована — усі гейтовані записи повертають false. */
  blocked: false,
}));

// W1-PANTRY-APPEND стадія 2 — `consume_from_pantry` тепер емітує ledger-подію
// поряд зі старим `persistPantries`. Мок ловить payload без реального
// SQLite/dual-write шляху — той шлях покритий adapter/hook-тестами.
const appendPantryEventSpy = vi.hoisted(() => vi.fn());

vi.mock("../../../modules/nutrition/lib/nutritionStorage", async () => {
  const domain = await import("@sergeant/nutrition-domain");
  return {
    // Pure domain helpers stay real — they produce the canonical Meal shape.
    addLogEntry: domain.addLogEntry,
    removeLogEntry: domain.removeLogEntry,
    loadNutritionLog: vi.fn(() => domain.normalizeNutritionLog(mem.log)),
    persistNutritionLog: vi.fn((next: unknown) => {
      mem.log = domain.normalizeNutritionLog(next ?? {}) as Record<
        string,
        { meals: unknown[] }
      >;
      return true;
    }),
    loadNutritionPrefs: vi.fn(() => ({
      ...domain.defaultNutritionPrefs(),
      ...mem.prefs,
    })),
    loadLatestNutritionPrefs: vi.fn(() => ({
      ...domain.defaultNutritionPrefs(),
      ...mem.prefs,
    })),
    patchNutritionPrefs: vi.fn((patch: Record<string, unknown>) => {
      if (mem.blocked) return false;
      mem.prefs = { ...mem.prefs, ...patch };
      return true;
    }),
    loadPantries: vi.fn(() => mem.pantries ?? [domain.makeDefaultPantry()]),
    loadActivePantryId: vi.fn(() => mem.active),
    persistPantries: vi.fn(
      (_k?: unknown, _ak?: unknown, p?: unknown, aid?: unknown) => {
        if (mem.blocked) return false;
        if (Array.isArray(p))
          mem.pantries = p as typeof mem.pantries extends infer T ? T : never;
        if (aid != null) mem.active = String(aid);
        return true;
      },
    ),
    appendNutritionPantryEvent: appendPantryEventSpy,
  };
});

vi.mock("../../../modules/nutrition/lib/waterStorage", async () => {
  const domain = await import("@sergeant/nutrition-domain");
  return {
    loadWaterLog: vi.fn(() => ({ ...mem.water })),
    saveWaterLog: vi.fn((log: unknown) => {
      if (mem.blocked) return false;
      mem.water = domain.normalizeWaterLog(log) as Record<string, number>;
      return true;
    }),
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
import { persistNutritionLog } from "../../../modules/nutrition/lib/nutritionStorage";
import { saveWaterLog } from "../../../modules/nutrition/lib/waterStorage";
import { persistShoppingList } from "../../../modules/nutrition/lib/shoppingListStorage";
import type { ChatAction } from "./types";

beforeEach(() => {
  mem.log = {};
  mem.prefs = {};
  mem.pantries = null;
  mem.active = "home";
  mem.water = {};
  mem.shopping = null;
  mem.blocked = false;
  localStorage.clear();
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T12:00:00"));
});
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

function call(action: ChatAction): string {
  const out = handleNutritionAction(action);
  if (out == null) {
    throw new Error(`handler returned ${typeof out}, expected string|object`);
  }
  return typeof out === "string" ? out : out.result;
}

function dayMeals(dateKey: string): unknown[] {
  return mem.log[dateKey]?.meals ?? [];
}

// ---------------------------------------------------------------------------
// log_meal
// ---------------------------------------------------------------------------
describe("log_meal", () => {
  it("happy: logs meal with macros", () => {
    const out = call({
      name: "log_meal",
      input: {
        name: "Курка з рисом",
        kcal: 500,
        protein_g: 40,
        fat_g: 15,
        carbs_g: 50,
      },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Курка з рисом");
    expect(out).toContain("500");
  });

  it("error: empty name is rejected, nothing is written", () => {
    const out = call({
      name: "log_meal",
      input: { name: "", kcal: 200 },
    });
    expect(out).toContain("назва");
    expect(persistNutritionLog).not.toHaveBeenCalled();
  });

  it.each([undefined, "abc", -5, 20_000])(
    "error: kcal %s is rejected, nothing is written",
    (kcal) => {
      const out = call({
        name: "log_meal",
        input: { name: "Борщ", kcal: kcal as number },
      });
      expect(out).toContain("мають бути");
      expect(persistNutritionLog).not.toHaveBeenCalled();
    },
  );

  it("date: пише на названий минулий день і каже про це", () => {
    const out = call({
      name: "log_meal",
      input: { name: "Борщ", kcal: 300, date: "2026-04-20" },
    });
    expect(out).toContain("2026-04-20");
    expect(dayMeals("2026-04-20")).toHaveLength(1);
    expect(dayMeals("2026-04-22")).toHaveLength(0);
  });

  it("date: майбутня чи криво записана дата відхиляється", () => {
    const future = call({
      name: "log_meal",
      input: { name: "Борщ", kcal: 300, date: "2026-04-25" },
    });
    expect(future).toContain("майбутній");
    const bad = call({
      name: "log_meal",
      input: { name: "Борщ", kcal: 300, date: "вчора" },
    });
    expect(bad).toContain("YYYY-MM-DD");
    expect(persistNutritionLog).not.toHaveBeenCalled();
  });

  it("data-04: persist відхилено — відповідає «ще завантажуються»", () => {
    vi.mocked(persistNutritionLog).mockReturnValueOnce(false);
    const out = call({ name: "log_meal", input: { name: "Борщ", kcal: 300 } });
    expect(out).toContain("ще завантажуються");
  });

  it("canonical: meal lands in the SQLite-backed store via persistNutritionLog", () => {
    const out = call({
      name: "log_meal",
      input: { name: "Яблуко", kcal: 50 },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("записано");
    // The fix: goes through the canonical wrapper, not raw lsSet.
    expect(persistNutritionLog).toHaveBeenCalled();
    expect(dayMeals("2026-04-22")).toHaveLength(1);
    expect((dayMeals("2026-04-22")[0] as { name: string }).name).toBe("Яблуко");
  });
});

// Фідбек власника 2026-11-30: «написав, що поснідав» — запис ставав
// «Перекусом о 00:00», бо тул не мав ні прийому, ні часу.
describe("log_meal · прийом і час", () => {
  type Row = { mealType: string; time: string };
  it("бере прийом, який назвала людина, і поточний час", () => {
    call({
      name: "log_meal",
      input: { name: "Сирник", kcal: 320, meal_type: "breakfast" },
    });
    const meal = dayMeals("2026-04-22")[0] as Row;
    expect(meal.mealType).toBe("breakfast");
    expect(meal.time).toBe("12:00");
  });

  it("бере час, який назвала людина, і виводить з нього прийом", () => {
    call({
      name: "log_meal",
      input: { name: "Омлет", kcal: 300, time: "8.30" },
    });
    const meal = dayMeals("2026-04-22")[0] as Row;
    expect(meal.time).toBe("08:30");
    expect(meal.mealType).toBe("breakfast");
  });

  it("названий прийом сильніший за годину з часу", () => {
    call({
      name: "log_meal",
      input: { name: "Йогурт", kcal: 120, time: "8:30", meal_type: "snack" },
    });
    const meal = dayMeals("2026-04-22")[0] as Row;
    expect(meal.time).toBe("08:30");
    expect(meal.mealType).toBe("snack");
  });

  it("без валідного прийому й часу — прийом за годиною, час пристрою", () => {
    // Системний час заморожено на 12:00 локального часу (beforeEach).
    call({
      name: "log_meal",
      input: { name: "Кава", kcal: 5, meal_type: "brunch", time: "25:00" },
    });
    const meal = dayMeals("2026-04-22")[0] as Row;
    expect(meal.time).toBe("12:00");
    expect(meal.mealType).toBe("lunch");
  });
});

// Аудит data-01: id страви був `m_<Date.now()>`, тобто передбачуваний і
// однаковий у межах однієї мілісекунди; `nutrition_meals` має глобальний PK.
// Системний час тут заморожений fake-таймерами.
describe("log_meal · id страви", () => {
  it("дві страви в ту саму мілісекунду мають різні непередбачувані id", () => {
    call({ name: "log_meal", input: { name: "Яблуко", kcal: 50 } });
    call({ name: "log_meal", input: { name: "Груша", kcal: 60 } });
    const ids = (dayMeals("2026-04-22") as Array<{ id: string }>).map(
      (m) => m.id,
    );
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) {
      expect(id).toMatch(/^m_[0-9a-f]{8}-[0-9a-f]{4}-/);
      expect(id).not.toContain(String(Date.now()));
    }
  });
});

// ADR-0078: «сьогодні» журналу — доба ПРИСТРОЮ. О 22:00 UTC київська доба
// вже наступна, а запис має лягти на день, який показує телефон.
describe("log_meal / log_water · неявна дата біля межі доби", () => {
  it("кладе їжу і воду на день пристрою, не на київський", () => {
    vi.setSystemTime(new Date("2026-04-22T22:00:00Z"));
    call({ name: "log_meal", input: { name: "Кефір", kcal: 100 } });
    call({ name: "log_water", input: { amount_ml: 300 } });
    expect(dayMeals("2026-04-22")).toHaveLength(1);
    expect(dayMeals("2026-04-23")).toHaveLength(0);
    expect(mem.water["2026-04-22"]).toBe(300);
    expect(mem.water["2026-04-23"]).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// log_water
// ---------------------------------------------------------------------------
describe("log_water", () => {
  it("happy: logs water intake via saveWaterLog", () => {
    const out = call({
      name: "log_water",
      input: { amount_ml: 500 },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("500");
    expect(out).toContain("мл");
    expect(saveWaterLog).toHaveBeenCalled();
    expect(mem.water["2026-04-22"]).toBe(500);
  });

  it("error: non-positive amount returns error", () => {
    const out = call({
      name: "log_water",
      input: { amount_ml: 0 },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Некоректна");
  });

  it("shape: result is a non-empty string", () => {
    const out = call({
      name: "log_water",
      input: { amount_ml: 250 },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// add_to_shopping_list
// ---------------------------------------------------------------------------
describe("add_to_shopping_list", () => {
  it("happy: adds item to shopping list via persistShoppingList", () => {
    const out = call({
      name: "add_to_shopping_list",
      input: { name: "Молоко" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Молоко");
    expect(out).toContain("додано");
    expect(persistShoppingList).toHaveBeenCalled();
  });

  it("happy: updates existing item", () => {
    call({ name: "add_to_shopping_list", input: { name: "Молоко" } });
    const out = call({
      name: "add_to_shopping_list",
      input: { name: "Молоко", quantity: "2л" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("оновлено");
  });

  it("error: empty name returns error", () => {
    const out = call({
      name: "add_to_shopping_list",
      input: { name: "" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Потрібна");
  });

  it("shape: result is a non-empty string", () => {
    const out = call({
      name: "add_to_shopping_list",
      input: { name: "Яблука", category: "Фрукти" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Фрукти");
  });
});

// ---------------------------------------------------------------------------
// clear_pantry
// ---------------------------------------------------------------------------
describe("clear_pantry", () => {
  it("happy: прибирає всі позиції", () => {
    mem.pantries = [
      {
        id: "home",
        name: "Комора",
        items: [{ name: "Молоко" }, { name: "Хліб" }, { name: "Сіль" }],
      },
    ];
    const out = call({ name: "clear_pantry", input: {} });
    expect(typeof out).toBe("string");
    expect(out).toContain("3 позиції");
    expect(mem.pantries[0]!.items).toHaveLength(0);
  });

  it("ідемпотентно: порожня комора не помилка", () => {
    mem.pantries = [{ id: "home", name: "Домашня", items: [] }];
    const out = call({ name: "clear_pantry", input: {} });
    expect(out).toContain("і так порожня");
    expect(appendPantryEventSpy).not.toHaveBeenCalled();
  });

  /**
   * Чекпойнт `adjust` з `absQty: 0`, а не `consume` з дельтою: у коморі
   * бувають позиції без кількості («сіль»), для яких дельти не існує, а
   * журнал усе одно має зійтися (ADR-0077).
   */
  it("пише в журнал чекпойнт на кожну прибрану позицію", () => {
    mem.pantries = [
      {
        id: "home",
        name: "Домашня",
        items: [{ name: "Молоко", qty: 2, unit: "л" }, { name: "Сіль" }],
      },
    ];
    call({ name: "clear_pantry", input: {} });

    expect(appendPantryEventSpy).toHaveBeenCalledTimes(2);
    for (const [event] of appendPantryEventSpy.mock.calls) {
      expect(event).toMatchObject({
        pantryId: "home",
        kind: "adjust",
        absQty: 0,
        deltaQty: null,
        source: "chat_tool",
      });
    }
  });

  // Комора одна, місця це її полиці: лишити холодильник повним після
  // «очистити комору» означало б збрехати про виконану дію.
  it("очищає всі місця, а не одну полицю", () => {
    mem.active = "dacha";
    mem.pantries = [
      { id: "home", name: "Комора", items: [{ name: "Молоко" }] },
      { id: "freezer", name: "Морозилка", items: [{ name: "Пельмені" }] },
    ];
    const out = call({ name: "clear_pantry", input: {} });

    expect(out).toContain("2 позиції");
    expect(mem.pantries[0]!.items).toHaveLength(0);
    expect(mem.pantries[1]!.items).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// consume_from_pantry
// ---------------------------------------------------------------------------
describe("consume_from_pantry", () => {
  it("happy: removes item from pantry", () => {
    mem.pantries = [
      { id: "home", name: "Домашня", items: [{ name: "Молоко" }] },
    ];
    const out = call({
      name: "consume_from_pantry",
      input: { name: "Молоко" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Молоко");
    expect(out).toContain("прибрано");
    expect(mem.pantries[0]!.items).toHaveLength(0);
  });

  // Активної комори більше немає: пошук в одній полиці означав би «не
  // знайдено» для всього, що лежить у холодильнику чи морозилці.
  it("finds the item in any storage place", () => {
    mem.active = "home";
    mem.pantries = [
      { id: "home", name: "Комора", items: [{ name: "Гречка" }] },
      { id: "freezer", name: "Морозилка", items: [{ name: "Пельмені" }] },
    ];
    const out = call({
      name: "consume_from_pantry",
      input: { name: "Пельмені" },
    });
    expect(out).toContain("прибрано");
    expect(mem.pantries[1]!.items).toHaveLength(0);
    expect(mem.pantries[0]!.items).toHaveLength(1);
  });

  it("error: item not found in pantry returns error", () => {
    mem.pantries = [{ id: "home", name: "Домашня", items: [{ name: "Хліб" }] }];
    const out = call({
      name: "consume_from_pantry",
      input: { name: "nonexistent" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("не знайдено");
  });

  it("error: empty name returns error", () => {
    const out = call({
      name: "consume_from_pantry",
      input: { name: "" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Потрібна");
  });

  it("shape: result is a non-empty string", () => {
    mem.pantries = [{ id: "home", name: "Домашня", items: [{ name: "Сир" }] }];
    const out = call({
      name: "consume_from_pantry",
      input: { name: "Сир" },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });

  // W1-PANTRY-APPEND стадія 2, ADR-0077 §6 (E-2) — раніше видаляло позицію
  // ВСЛІПУ, ігноруючи qty; тепер записує ЧЕСНУ дельту (= та qty, що щойно
  // зникла), а не вигадану частку.
  it("з відомою qty → 'consume' з deltaQty = -(qty позиції)", () => {
    mem.pantries = [
      {
        id: "home",
        name: "Домашня",
        items: [{ name: "Молоко", qty: 500, unit: "мл" }],
      },
    ];
    call({ name: "consume_from_pantry", input: { name: "Молоко" } });
    expect(appendPantryEventSpy).toHaveBeenCalledTimes(1);
    const event = appendPantryEventSpy.mock.calls[0]![0];
    expect(event).toMatchObject({
      kind: "consume",
      deltaQty: -500,
      unit: "мл",
      source: "chat_tool",
    });
  });

  it("без відомої qty (напр. «сіль») — НЕ емітить подію", () => {
    mem.pantries = [
      { id: "home", name: "Домашня", items: [{ name: "Сіль", qty: null }] },
    ];
    call({ name: "consume_from_pantry", input: { name: "Сіль" } });
    expect(appendPantryEventSpy).not.toHaveBeenCalled();
  });

  it("продукт не знайдено → подія не емітується", () => {
    mem.pantries = [{ id: "home", name: "Домашня", items: [{ name: "Хліб" }] }];
    call({ name: "consume_from_pantry", input: { name: "nonexistent" } });
    expect(appendPantryEventSpy).not.toHaveBeenCalled();
  });

  // Часткове списання: схема тула отримала опційне `qty` (SYSTEM_PROMPT_VERSION
  // v14). До цього модель фізично не могла сказати «спиши 200» — і позиція
  // зникала цілком навіть тоді, коли людина спожила частину.
  it("з qty менше залишку → зменшує позицію і пише дельту рівно на спожите", () => {
    mem.pantries = [
      {
        id: "home",
        name: "Домашня",
        items: [{ name: "Молоко", qty: 500, unit: "мл" }],
      },
    ];
    const out = call({
      name: "consume_from_pantry",
      input: { name: "Молоко", qty: 200 },
    });
    expect(mem.pantries[0]!.items).toHaveLength(1);
    expect(mem.pantries[0]!.items[0]).toMatchObject({ qty: 300 });
    expect(out).toContain("200");
    expect(out).toContain("300");
    expect(appendPantryEventSpy).toHaveBeenCalledTimes(1);
    expect(appendPantryEventSpy.mock.calls[0]![0]).toMatchObject({
      kind: "consume",
      deltaQty: -200,
      unit: "мл",
    });
  });

  it("qty рядком (модель шле і так) — теж часткове списання", () => {
    mem.pantries = [
      {
        id: "home",
        name: "Домашня",
        items: [{ name: "Рис", qty: 1000, unit: "г" }],
      },
    ];
    call({
      name: "consume_from_pantry",
      input: { name: "Рис", qty: "250" },
    });
    expect(mem.pantries[0]!.items[0]).toMatchObject({ qty: 750 });
    expect(appendPantryEventSpy.mock.calls[0]![0]).toMatchObject({
      deltaQty: -250,
    });
  });

  // Прохання на більше, ніж є, НЕ створює відʼємного залишку і НЕ пише
  // дельту більшу за наявне: журнал фіксує те, що фактично зникло.
  it("з qty ≥ залишку → прибирає позицію, дельта = наявний залишок", () => {
    mem.pantries = [
      {
        id: "home",
        name: "Домашня",
        items: [{ name: "Молоко", qty: 500, unit: "мл" }],
      },
    ];
    const out = call({
      name: "consume_from_pantry",
      input: { name: "Молоко", qty: 900 },
    });
    expect(mem.pantries[0]!.items).toHaveLength(0);
    expect(out).toContain("прибрано");
    expect(appendPantryEventSpy.mock.calls[0]![0]).toMatchObject({
      deltaQty: -500,
    });
  });
});

// ---------------------------------------------------------------------------
// set_daily_plan
// ---------------------------------------------------------------------------
describe("set_daily_plan", () => {
  it("happy: sets daily nutrition targets", () => {
    const out = call({
      name: "set_daily_plan",
      input: { kcal: 2500, protein_g: 150 },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("2 500");
    expect(out).toContain("150");
  });

  it("error: no valid values returns error", () => {
    const out = call({
      name: "set_daily_plan",
      input: {},
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Немає");
  });

  // logic-03: set_daily_plan перезаписує ціль без підтвердження — потрібен undo.
  it("logic-03: повертає undo, що повертає старі значення лише змінених полів", () => {
    mem.prefs = {
      dailyTargetKcal: 1800,
      dailyTargetProtein_g: 120,
      waterGoalMl: 2750,
    };
    const out = handleNutritionAction({
      name: "set_daily_plan",
      input: { kcal: 2500, protein_g: 150 },
    });
    expect(typeof out).toBe("object");
    const undoable = out as { result: string; undo: () => void };
    expect(typeof undoable.undo).toBe("function");
    expect(mem.prefs["dailyTargetKcal"]).toBe(2500);
    expect(mem.prefs["dailyTargetProtein_g"]).toBe(150);

    // Поле, змінене між дією й відкатом (не з цього плану), не відкочується.
    mem.prefs["waterGoalMl"] = 3000;
    undoable.undo();
    expect(mem.prefs["dailyTargetKcal"]).toBe(1800);
    expect(mem.prefs["dailyTargetProtein_g"]).toBe(120);
    expect(mem.prefs["waterGoalMl"]).toBe(3000);
  });

  it("canonical: plan persists via patchNutritionPrefs", () => {
    const out = call({
      name: "set_daily_plan",
      input: { kcal: 2000 },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("оновлено");
    expect(mem.prefs["dailyTargetKcal"]).toBe(2000);
  });
});

describe("data-04: Їжа ще не гідратована", () => {
  const LOADING = "Дані Їжі ще завантажуються, спробуй за кілька секунд.";

  it("set_daily_plan: persist відхилено — відповідає «ще завантажуються», а не успіхом", () => {
    mem.blocked = true;
    const out = call({
      name: "set_daily_plan",
      input: { kcal: 2000 },
    });
    expect(out).toBe(LOADING);
    expect(mem.prefs["dailyTargetKcal"]).toBeUndefined();
  });

  it("set_daily_plan: пише лише змінені поля, решту prefs не чіпає", () => {
    mem.prefs = { waterGoalMl: 2750, reminderEnabled: true };
    call({ name: "set_daily_plan", input: { kcal: 2000 } });
    expect(mem.prefs).toMatchObject({
      dailyTargetKcal: 2000,
      waterGoalMl: 2750,
      reminderEnabled: true,
    });
  });

  it("log_water: запис відхилено — відповідає «ще завантажуються»", () => {
    mem.blocked = true;
    const out = handleNutritionAction({
      name: "log_water",
      input: { amount_ml: 300 },
    });
    expect(out).toBe(LOADING);
    expect(mem.water).toEqual({});
  });

  it("add_to_shopping_list: запис відхилено — відповідає «ще завантажуються»", () => {
    mem.blocked = true;
    const out = handleNutritionAction({
      name: "add_to_shopping_list",
      input: { name: "Молоко" },
    });
    expect(out).toBe(LOADING);
    expect(mem.shopping).toBeNull();
  });

  // rel-16: persistPantries віддавав `false`, а екзекутор його ігнорував і
  // рапортував «прибрано з комори» без запису.
  it("consume_from_pantry: комору не гідровано — не рапортує «прибрано»", () => {
    mem.pantries = [
      { id: "home", name: "Домашня", items: [{ name: "Молоко" }] },
    ];
    mem.blocked = true;
    const out = handleNutritionAction({
      name: "consume_from_pantry",
      input: { name: "Молоко" },
    });
    expect(out).toBe(LOADING);
    expect(mem.pantries[0]!.items).toHaveLength(1);
    expect(appendPantryEventSpy).not.toHaveBeenCalled();
  });

  it("clear_pantry: комору не гідровано — не рапортує «очищено»", () => {
    mem.pantries = [
      { id: "home", name: "Комора", items: [{ name: "Молоко" }] },
    ];
    mem.blocked = true;
    const out = handleNutritionAction({ name: "clear_pantry", input: {} });
    expect(out).toBe(LOADING);
    expect(mem.pantries[0]!.items).toHaveLength(1);
    expect(appendPantryEventSpy).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// log_weight  (fizruk daily-log — still on raw LS, fixed in a follow-up)
// ---------------------------------------------------------------------------
describe("log_weight", () => {
  it("happy: logs weight", () => {
    const out = call({
      name: "log_weight",
      input: { weight_kg: 82 },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("82");
    expect(out).toContain("кг");
  });

  it("error: invalid weight returns error", () => {
    const out = call({
      name: "log_weight",
      input: { weight_kg: -5 },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("додатн");
  });

  it("shape: result is a non-empty string", () => {
    const out = call({
      name: "log_weight",
      input: { weight_kg: 80 },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// suggest_meal
// ---------------------------------------------------------------------------
describe("suggest_meal", () => {
  it("happy: returns meal suggestion based on prefs", () => {
    mem.prefs = { dailyTargetKcal: 2000, dailyTargetProtein_g: 120 };
    const out = call({
      name: "suggest_meal",
      input: {},
    });
    expect(out).toMatch(/Залишилось: 2\s000 ккал/);
    expect(out).toContain("Залишилось білка: 120 г");
  });

  it("без цілі: каже, що ціль не задана, і не вигадує залишок", () => {
    const out = call({ name: "suggest_meal", input: {} });
    expect(out).toContain("Ціль не задана");
    expect(out).not.toContain("Залишилось");
    expect(out).not.toContain("2 000");
    expect(out).not.toContain("Рекомендацію сформовано");
  });

  it("happy: includes focus when provided", () => {
    const out = call({
      name: "suggest_meal",
      input: { focus: "білок" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("білок");
  });

  it("shape: result always contains summary data", () => {
    mem.prefs = { dailyTargetKcal: 2500, dailyTargetProtein_g: 150 };
    const out = call({ name: "suggest_meal", input: {} });
    expect(typeof out).toBe("string");
    expect(out).toContain("ккал");
  });
});

// ---------------------------------------------------------------------------
// copy_meal_from_date
// ---------------------------------------------------------------------------
describe("copy_meal_from_date", () => {
  it("undo прибирає лише скопійовані прийоми", () => {
    const meal = {
      id: "m_old",
      name: "Сніданок",
      macros: { kcal: 400, protein_g: 30, fat_g: 15, carbs_g: 40 },
    };
    mem.log = { "2026-04-20": { meals: [meal, { ...meal, id: "m_old2" }] } };
    const out = handleNutritionAction({
      name: "copy_meal_from_date",
      input: { source_date: "2026-04-20" },
    });
    if (typeof out !== "object" || out == null) throw new Error("no undo");
    expect(dayMeals("2026-04-22")).toHaveLength(2);
    out.undo?.();
    expect(mem.log["2026-04-22"]).toBeUndefined();
    expect(dayMeals("2026-04-20")).toHaveLength(2);
  });

  it("happy: copies meals from source date", () => {
    mem.log = {
      "2026-04-20": {
        meals: [
          {
            id: "m_old",
            name: "Сніданок",
            macros: { kcal: 400, protein_g: 30, fat_g: 15, carbs_g: 40 },
          },
        ],
      },
    };
    const out = call({
      name: "copy_meal_from_date",
      input: { source_date: "2026-04-20" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Скопійовано");
    expect(out).toContain("1");
    expect(out).toContain("400");
    expect(dayMeals("2026-04-22")).toHaveLength(1);
  });

  it("error: invalid date format returns error", () => {
    const out = call({
      name: "copy_meal_from_date",
      input: { source_date: "bad" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("YYYY-MM-DD");
  });

  it("error: no meals on source date returns error", () => {
    const out = call({
      name: "copy_meal_from_date",
      input: { source_date: "2026-04-01" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("немає");
  });

  it("shape: result is a non-empty string", () => {
    mem.log = {
      "2026-04-20": {
        meals: [
          {
            id: "m1",
            name: "X",
            macros: { kcal: 100, protein_g: 10, fat_g: 5, carbs_g: 15 },
          },
        ],
      },
    };
    const out = call({
      name: "copy_meal_from_date",
      input: { source_date: "2026-04-20", meal_index: 0 },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// plan_meals_for_day
// ---------------------------------------------------------------------------
describe("plan_meals_for_day", () => {
  it("happy: plans meals based on targets", () => {
    const out = call({
      name: "plan_meals_for_day",
      input: { target_kcal: 2000, meals_count: 4 },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("4");
    expect(out).toContain("2 000");
    expect(out).toContain("500");
  });

  it("happy: uses defaults when no input", () => {
    mem.prefs = { dailyTargetKcal: 1800 };
    const out = call({
      name: "plan_meals_for_day",
      input: {},
    });
    expect(out).toMatch(/Планую 3 прийомів на 1\s800/);
  });

  it("без цілі в застосунку й у запиті: чесна відмова замість 2000 ккал", () => {
    const out = call({ name: "plan_meals_for_day", input: {} });
    expect(out).toContain("не задано");
    expect(out).not.toContain("2 000");
  });

  it("shape: result is a non-empty string with recommendation", () => {
    const out = call({
      name: "plan_meals_for_day",
      input: { preferences: "вегетаріанська", target_kcal: 1900 },
    });
    expect(out).toContain("вегетаріанська");
    expect(out).not.toContain("Рекомендацію сформовано");
  });
});

// ---------------------------------------------------------------------------
// log_meal · undo
// ---------------------------------------------------------------------------
describe("log_meal · undo", () => {
  it("повертає {undo} що видаляє щойно доданий прийом", () => {
    const out = handleNutritionAction({
      name: "log_meal",
      input: { name: "Сніданок", kcal: 450 },
    });
    if (typeof out === "string" || out == null) {
      throw new Error(`expected undoable result, got ${typeof out}`);
    }
    expect(out.result).toContain("Сніданок");
    expect(dayMeals("2026-04-22")).toHaveLength(1);

    out.undo?.();

    // Day is removed entirely коли meals = 0 (cleanup empty days).
    expect(mem.log["2026-04-22"]).toBeUndefined();
  });

  it("undo прибирає тільки свій прийом, інші лишаються", () => {
    const first = handleNutritionAction({
      name: "log_meal",
      input: { name: "Перший", kcal: 100 },
    });
    if (typeof first === "string" || first == null)
      throw new Error("expected object");

    // Просуваємо час щоб другий meal отримав інший id
    vi.advanceTimersByTime(1000);
    handleNutritionAction({
      name: "log_meal",
      input: { name: "Другий", kcal: 200 },
    });

    first.undo!();

    expect(dayMeals("2026-04-22")).toHaveLength(1);
    expect((dayMeals("2026-04-22")[0] as { name: string }).name).toBe("Другий");
  });

  it("undo ідемпотентний — повторний виклик не кидає", () => {
    const out = handleNutritionAction({
      name: "log_meal",
      input: { name: "Обід", kcal: 600 },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");

    out.undo?.();
    expect(() => out.undo!()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// log_water · undo
// ---------------------------------------------------------------------------
describe("log_water · undo", () => {
  it("undo віднімає рівно ту ж кількість ml назад до prev", () => {
    const out = handleNutritionAction({
      name: "log_water",
      input: { amount_ml: 250, date: "2025-04-29" },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");

    expect(mem.water["2025-04-29"]).toBe(250);

    out.undo?.();
    expect(mem.water["2025-04-29"]).toBeUndefined();
  });

  it("undo поверх існуючого значення — повертає до prev", () => {
    mem.water = { "2025-04-29": 500 };
    const out = handleNutritionAction({
      name: "log_water",
      input: { amount_ml: 200, date: "2025-04-29" },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");
    expect(mem.water["2025-04-29"]).toBe(700);

    out.undo?.();
    expect(mem.water["2025-04-29"]).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// add_to_shopping_list · undo
// ---------------------------------------------------------------------------
describe("add_to_shopping_list · undo", () => {
  it("undo прибирає щойно додану позицію у новій категорії", () => {
    const out = handleNutritionAction({
      name: "add_to_shopping_list",
      input: { name: "Молоко", quantity: "1л", category: "Молочка" },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");

    out.undo?.();
    const cur = mem.shopping as { categories?: unknown[] } | null;
    expect(cur?.categories ?? []).toHaveLength(0);
  });

  it("оновлення існуючого item: return string без undo (no-op для undo-flow)", () => {
    mem.shopping = {
      categories: [
        {
          name: "Інше",
          items: [{ id: "si_1", name: "Хліб", quantity: "1", checked: false }],
        },
      ],
    };
    const out = handleNutritionAction({
      name: "add_to_shopping_list",
      input: { name: "Хліб", quantity: "2" },
    });
    expect(typeof out).toBe("string");
  });
});
