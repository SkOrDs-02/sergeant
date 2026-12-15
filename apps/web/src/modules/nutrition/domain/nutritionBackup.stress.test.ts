/**
 * Стрес імпорту/експорту бекапу Їжі: круговий обхід на згенерованих станах,
 * зіпсовані файли, забруднення прототипів, дублікати id.
 */
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

const triggerSpy = vi.fn();

vi.mock("../lib/sqliteWriter/index", async () => {
  const actual = await vi.importActual<
    typeof import("../lib/sqliteWriter/index")
  >("../lib/sqliteWriter/index");
  return {
    ...actual,
    triggerNutritionDualWrite: (...args: unknown[]) => triggerSpy(...args),
    isNutritionDualWriteRegistered: () => true,
    getNutritionDualWriteUserId: () => "user-1",
  };
});

import { __setNutritionSqliteCacheForTests } from "../lib/sqliteReader";
import type { NutritionDualWriteState } from "../lib/sqliteWriter/diff";
import {
  applyNutritionBackupPayload,
  buildNutritionBackupPayload,
  NUTRITION_BACKUP_KIND,
  validateNutritionBackupPayload,
} from "./nutritionBackup";

type Call = [NutritionDualWriteState, NutritionDualWriteState];
const calls = () => triggerSpy.mock.calls as Call[];

/** Остання «наступна» картина слайсу, який імпорт справді записав. */
function written() {
  const pantries = [...calls()]
    .reverse()
    .find(([, n]) => n.pantries.length > 0);
  const meals = [...calls()].reverse().find(([, n]) => n.meals.length > 0);
  return {
    pantries: pantries?.[1].pantries ?? [],
    meals: meals?.[1].meals ?? [],
  };
}

const file = (data: unknown, over: Record<string, unknown> = {}) => ({
  kind: NUTRITION_BACKUP_KIND,
  schemaVersion: 2,
  exportedAt: "2026-12-15T00:00:00.000Z",
  data,
  ...over,
});

const emptyCache = () =>
  __setNutritionSqliteCacheForTests({
    pantries: [],
    log: {} as never,
    activePantryId: null,
  });

beforeEach(() => {
  triggerSpy.mockReset();
  emptyCache();
});

const NAMES = ["яйця", "молоко", "Сир 🧀", "a::b", "рис"];
const itemArb = fc.record({
  name: fc.constantFrom(...NAMES),
  qty: fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 9999 })),
  unit: fc.oneof(fc.constant(null), fc.constantFrom("г", "шт", "мл")),
  notes: fc.oneof(fc.constant(null), fc.constantFrom("н1", "н2")),
});
const pantryArb = fc.uniqueArray(
  fc.record({
    id: fc.constantFrom("home", "dacha", "p::2", "🏠", "x y"),
    name: fc.constantFrom("Дім", "Дача", "Комора"),
    text: fc.constantFrom("", "яйця, сир"),
    items: fc.uniqueArray(itemArb, { selector: (i) => i.name, maxLength: 5 }),
  }),
  { selector: (p) => p.id, minLength: 1, maxLength: 4 },
);
const dayArb = fc.constantFrom(
  "2026-01-01",
  "2026-02-28",
  "2024-02-29",
  "2026-12-31",
);
const mealArb = fc.record({
  name: fc.constantFrom("Омлет", "Борщ", "Салат"),
  time: fc.constantFrom("08:00", "13:30"),
  kcal: fc.integer({ min: 0, max: 3000 }),
});
const logArb = fc.dictionary(
  dayArb,
  fc.array(mealArb, { minLength: 1, maxLength: 4 }),
);

describe("бекап Їжі: круговий обхід на згенерованих станах", () => {
  it("export -> JSON -> import (replace) відновлює комори і журнал", () => {
    fc.assert(
      fc.property(pantryArb, logArb, (pantries, logIn) => {
        triggerSpy.mockReset();
        const log: Record<string, { meals: unknown[] }> = {};
        let n = 0;
        for (const [day, meals] of Object.entries(logIn)) {
          log[day] = {
            meals: meals.map((m) => ({
              id: `m${n++}`,
              name: m.name,
              time: m.time,
              mealType: "snack",
              label: "Перекус",
              macros: { kcal: m.kcal, protein_g: 1, fat_g: 1, carbs_g: 1 },
              source: "manual",
              macroSource: "manual",
            })),
          };
        }
        __setNutritionSqliteCacheForTests({
          pantries: pantries as never,
          log: log as never,
          activePantryId: pantries[0]!.id,
        });
        const exported = JSON.parse(
          JSON.stringify(buildNutritionBackupPayload()),
        ) as unknown;

        triggerSpy.mockReset();
        emptyCache();
        void applyNutritionBackupPayload(exported, "replace");

        const w = written();
        expect(w.pantries.map((p) => [p.id, p.name, p.text])).toEqual(
          pantries.map((p) => [p.id, p.name, p.text]),
        );
        expect(
          w.pantries.map((p) =>
            p.items.map((i) => [i.name, i.qty, i.unit, i.notes]),
          ),
        ).toEqual(
          pantries.map((p) =>
            p.items.map((i) => [i.name, i.qty, i.unit, i.notes]),
          ),
        );
        const flat = Object.entries(log).flatMap(([d, day]) =>
          (day.meals as { id: string; name: string }[]).map((m) => [
            d,
            m.id,
            m.name,
          ]),
        );
        expect(w.meals.map((m) => [m.dateKey, m.id, m.name]).sort()).toEqual(
          flat.sort(),
        );
      }),
      { seed: 20261215, numRuns: 60 },
    );
  });

  it("повторний експорт того, що імпортовано, збігається з першим файлом", () => {
    __setNutritionSqliteCacheForTests({
      pantries: [
        {
          id: "home",
          name: "Дім",
          text: "",
          items: [{ name: "яйця", qty: 2, unit: "шт", notes: null }],
        },
      ] as never,
      activePantryId: "home",
    });
    const first = JSON.parse(JSON.stringify(buildNutritionBackupPayload()));
    triggerSpy.mockReset();
    void applyNutritionBackupPayload(first, "replace");
    const second = JSON.parse(JSON.stringify(buildNutritionBackupPayload()));
    delete first.exportedAt;
    delete second.exportedAt;
    expect(second).toEqual(first);
  });
});

describe("бекап Їжі: зіпсовані файли", () => {
  const FATAL: [string, unknown][] = [
    ["null", null],
    ["масив", []],
    ["рядок", "hub-nutrition-backup"],
    ["число", 5],
    ["не той kind", file({}, { kind: "hub-finyk-backup" })],
    ["schemaVersion рядок", file({}, { schemaVersion: "2" })],
    ["без schemaVersion", file({}, { schemaVersion: undefined })],
    ["data null", file(null)],
    ["data масив", file([])],
    ["data рядок", file("x")],
  ];

  it.each(FATAL)(
    "%s: кидає зрозумілу помилку і нічого не пише",
    (_n, payload) => {
      expect(() => applyNutritionBackupPayload(payload)).toThrow(/бекап/i);
      expect(() => validateNutritionBackupPayload(payload)).toThrow();
      expect(triggerSpy).not.toHaveBeenCalled();
    },
  );

  const SOFT: [string, unknown][] = [
    [
      "секції не тих типів",
      {
        recipes: "x",
        shoppingList: [],
        goalPeriods: {},
        dayPlan: 5,
        weekPlan: [],
      },
    ],
    ["pantries обʼєкт", { pantries: { a: 1 } }],
    ["pantries зі сміттям", { pantries: [null, 5, "x", [], { items: 7 }] }],
    ["prefs рядок", { prefs: "x" }],
    ["prefs масив", { prefs: [1, 2] }],
    ["log масив", { log: [] }],
    ["log рядок", { log: "x" }],
    ["water рядок", { water: "x" }],
    [
      "water з мінусом і NaN-рядком",
      { water: { "2026-01-01": -5, "2026-01-02": "abc" } },
    ],
    ["activePantryId обʼєкт", { activePantryId: { a: 1 } }],
    ["зайві секції", { futureSection: { a: 1 }, another: [1, 2, 3] }],
    [
      "рядки замість чисел",
      { pantries: [{ id: "h", items: [{ name: "x", qty: "12", unit: 5 }] }] },
    ],
  ];

  it.each(SOFT)("%s: не кидає ні в replace, ні в merge", async (_n, data) => {
    for (const mode of ["replace", "merge"] as const) {
      triggerSpy.mockReset();
      await expect(
        applyNutritionBackupPayload(file(data), mode),
      ).resolves.toBeUndefined();
    }
  });

  it("зіпсований файл не переписує наявні дані наполовину", () => {
    __setNutritionSqliteCacheForTests({
      pantries: [{ id: "home", name: "Дім", text: "", items: [] }] as never,
    });
    expect(() =>
      applyNutritionBackupPayload(file({ pantries: [] }, { kind: "x" })),
    ).toThrow();
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it("майбутня версія схеми з невідомими секціями імпортує відоме", async () => {
    await applyNutritionBackupPayload(
      file(
        {
          pantries: [
            { id: "home", name: "Дім", text: "", items: [{ name: "рис" }] },
          ],
          holograms: [1],
        },
        { schemaVersion: 99 },
      ),
    );
    expect(written().pantries[0]?.items.map((i) => i.name)).toEqual(["рис"]);
  });

  it("гігантські масиви обробляються без падіння і за розумний час", async () => {
    const items = Array.from({ length: 30_000 }, (_, i) => ({
      name: `товар ${i}`,
      qty: i,
    }));
    const meals = Array.from({ length: 20_000 }, (_, i) => ({
      id: `m${i}`,
      name: `x${i}`,
    }));
    const t0 = performance.now();
    await applyNutritionBackupPayload(
      file({
        pantries: [{ id: "home", name: "Дім", text: "", items }],
        log: { "2026-01-01": { meals } },
        recipes: Array.from({ length: 3000 }, (_, i) => ({
          id: `r${i}`,
          title: `р${i}`,
        })),
      }),
    );
    expect(performance.now() - t0).toBeLessThan(8000);
    expect(written().pantries[0]?.items).toHaveLength(30_000);
    expect(written().meals).toHaveLength(20_000);
  });
});

describe("бекап Їжі: прототипи", () => {
  const POISON = JSON.parse(`{
    "kind": "${NUTRITION_BACKUP_KIND}", "schemaVersion": 2, "exportedAt": "x",
    "__proto__": {"polluted0": 1},
    "data": {
      "__proto__": {"polluted1": 1},
      "pantries": [{"__proto__": {"polluted2": 1}, "id": "home",
        "items": [{"__proto__": {"polluted3": 1}, "name": "x", "sources": [{"__proto__": {"polluted4": 1}, "name": "a", "unit": "г", "qty": 1}]}]}],
      "prefs": {"__proto__": {"polluted5": 1}, "constructor": {"prototype": {"polluted6": 1}}},
      "log": {"__proto__": {"meals": []}, "2026-01-01": {"meals": [{"__proto__": {"polluted7": 1}, "id": "m"}]}},
      "water": {"__proto__": 500, "2026-01-01": 100},
      "recipes": [{"__proto__": {"polluted8": 1}, "id": "r", "title": "t"}],
      "shoppingList": {"__proto__": {"polluted9": 1}, "categories": []}
    }
  }`) as unknown;

  it.each(["replace", "merge"] as const)(
    "%s не забруднює Object.prototype",
    async (mode) => {
      // Список покупок на холодному кеші відхиляється гейтом (data-03): це не збій.
      await applyNutritionBackupPayload(POISON, mode).catch(() => undefined);
      for (let i = 0; i < 10; i += 1) {
        expect(({} as Record<string, unknown>)[`polluted${i}`]).toBeUndefined();
      }
      expect(Object.keys(Object.prototype)).toEqual([]);
    },
  );
});

describe("бекап Їжі: дублікати id і межові значення", () => {
  it("комори з однаковими або порожніми id не зливаються в одну", async () => {
    await applyNutritionBackupPayload(
      file({
        pantries: [
          { id: "home", name: "А", text: "", items: [{ name: "a1" }] },
          { id: "home", name: "Б", text: "", items: [{ name: "b1" }] },
          { id: "", name: "В", text: "", items: [{ name: "c1" }] },
          { name: "Г", text: "", items: [{ name: "d1" }] },
        ],
      }),
    );
    const ps = written().pantries;
    expect(new Set(ps.map((p) => p.id)).size).toBe(ps.length);
    expect(ps.flatMap((p) => p.items.map((i) => i.name)).sort()).toEqual([
      "a1",
      "b1",
      "c1",
      "d1",
    ]);
  });

  it("відʼємна й нескінченна кількість позиції не потрапляє в комору", async () => {
    await applyNutritionBackupPayload(
      file({
        pantries: [
          {
            id: "home",
            name: "Дім",
            text: "",
            items: [
              { name: "мінус", qty: -5 },
              { name: "нескінченність", qty: "Infinity" },
              { name: "нуль", qty: 0 },
              { name: "ок", qty: "12" },
            ],
          },
        ],
      }),
    );
    const qty = Object.fromEntries(
      (written().pantries[0]?.items ?? []).map((i) => [i.name, i.qty]),
    );
    expect(qty).toEqual({ мінус: null, нескінченність: null, нуль: 0, ок: 12 });
  });

  it("merge не додає день, якого немає в календарі", async () => {
    const meal = { id: "m1", name: "x", time: "08:00" };
    await applyNutritionBackupPayload(
      file({
        pantries: [],
        log: {
          "2026-02-30": { meals: [{ ...meal, id: "bad1" }] },
          "2026-13-45": { meals: [{ ...meal, id: "bad2" }] },
          "2026-02-28": { meals: [meal] },
        },
      }),
      "merge",
    );
    expect(written().meals.map((m) => m.dateKey)).toEqual(["2026-02-28"]);
  });

  it("replace теж не пише день, якого немає в календарі", async () => {
    await applyNutritionBackupPayload(
      file({
        pantries: [],
        log: { "2026-02-30": { meals: [{ id: "bad", name: "x" }] } },
      }),
      "replace",
    );
    expect(written().meals).toEqual([]);
  });

  it("повторний merge того ж файлу ідемпотентний за id прийомів", async () => {
    const data = {
      pantries: [],
      log: { "2026-02-28": { meals: [{ id: "m1", name: "x" }] } },
    };
    await applyNutritionBackupPayload(file(data), "merge");
    const first = written().meals;
    // Кеш оновлюється лише після dual-write: імітуємо наздогнаний кеш.
    __setNutritionSqliteCacheForTests({
      pantries: [],
      log: {
        "2026-02-28": { meals: first.map((m) => ({ ...m, macros: {} })) },
      } as never,
    });
    triggerSpy.mockReset();
    await applyNutritionBackupPayload(file(data), "merge");
    expect(written().meals.filter((m) => m.id === "m1")).toHaveLength(1);
  });
});
