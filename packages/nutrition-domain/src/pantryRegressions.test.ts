/**
 * Регресії дефектів домену комори (аудит 2026-11): кожен тест тут падав до
 * виправлення. Живе окремо від профільних `*.test.ts`, щоб блок було видно
 * цілком.
 */
import { describe, expect, it } from "vitest";
import { applyConsumeToPantryItem } from "./pantryConsume.js";
import { densityFor, knownDensityGPerMl } from "./density.js";
import { mergeItems, mergeItemsDetailed } from "./mergeItems.js";
import { normalizePantries } from "./nutritionPantries.js";
import {
  derivePantryQty,
  sortPantryEvents,
  type PantryEvent,
} from "./pantryLedger.js";
import { isPantryItemLowStock } from "./pantryLowStock.js";
import {
  mergeItemsIntoPlacesDetailed,
  movePantryItem,
} from "./pantryPlacement.js";
import { pieceWeightFor } from "./pantryConsume.js";
import {
  consumeFromSources,
  isSamePurchaseSource,
  pantrySourcesInvariantHolds,
} from "./pantrySources.js";
import type { PantryItem, PantryItemSource } from "./pantryTextParser.js";
import type { Pantry } from "./nutritionTypes.js";
import { unitDimension } from "./units.js";

const it_ = (name: string, qty: number | null, unit: string | null) =>
  ({ name, qty, unit, notes: null }) satisfies PantryItem;

describe("mergeItems: точна арифметика (було roundNice)", () => {
  it.each([
    [it_("Борошно", 10, "кг"), it_("Борошно", 400, "г"), 10.4, "кг"],
    [it_("Борошно", 1, "кг"), it_("Борошно", 250, "г"), 1.25, "кг"],
    [it_("Борошно", 0.25, "кг"), it_("Борошно", 20, "г"), 0.27, "кг"],
    [it_("Борошно", 1, "кг"), it_("Борошно", 5, "г"), 1.005, "кг"],
  ])("%j + %j", (a, b, qty, unit) => {
    const [r] = mergeItems([a], [b]);
    expect(r).toMatchObject({ qty, unit });
  });
});

describe("mergeItems: невимірні одиниці", () => {
  it("«Кава 2 уп» + «Кава 3 уп» = 5 уп", () => {
    const [r] = mergeItems([it_("Кава", 2, "уп")], [it_("Кава", 3, "уп")]);
    expect(r).toMatchObject({ qty: 5, unit: "уп" });
  });

  it("форми одиниці однієї сутності збігаються («пачка» = «уп»)", () => {
    const [r] = mergeItems([it_("Кава", 2, "уп")], [it_("Кава", 1, "пачка")]);
    expect(r).toMatchObject({ qty: 3, unit: "уп" });
  });

  it("несумісні одиниці не зливаються, але кількість повертається в dropped", () => {
    const res = mergeItemsDetailed(
      [it_("Кава", 2, "уп")],
      [it_("Кава", 300, "г")],
    );
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({ qty: 2, unit: "уп" });
    expect(res.dropped).toEqual([
      expect.objectContaining({ name: "Кава", qty: 300, unit: "г" }),
    ]);
  });

  it("сумісне злиття нічого не віддає в dropped", () => {
    expect(
      mergeItemsDetailed([it_("Рис", 1, "кг")], [it_("Рис", 200, "г")]).dropped,
    ).toEqual([]);
  });

  it("mergeItemsIntoPlacesDetailed прокидає dropped", () => {
    const pantries: Pantry[] = [
      { id: "home", name: "Комора", items: [it_("Кава", 2, "уп")], text: "" },
    ];
    const res = mergeItemsIntoPlacesDetailed(
      pantries,
      [it_("Кава", 300, "г")],
      () => "home",
    );
    expect(res.dropped).toHaveLength(1);
  });
});

describe("movePantryItem: кількість не губиться", () => {
  const mk = (src: PantryItem, dst: PantryItem[]): Pantry[] => [
    { id: "home", name: "Комора", items: [src], text: "" },
    { id: "fridge", name: "Холодильник", items: dst, text: "" },
  ];

  it("«Кава 2 уп» у місце з «кава 1 уп» дає 3 уп", () => {
    const res = movePantryItem(
      mk(it_("Кава", 2, "уп"), [it_("кава", 1, "уп")]),
      { pantryId: "home", localIdx: 0 },
      "fridge",
    );
    expect(res.pantries[0]!.items).toHaveLength(0);
    expect(res.pantries[1]!.items).toHaveLength(1);
    expect(res.pantries[1]!.items[0]).toMatchObject({ qty: 3, unit: "уп" });
  });

  it("несумісні одиниці: позиція їде окремим рядком, а не зникає", () => {
    const res = movePantryItem(
      mk(it_("Кава", 2, "уп"), [it_("кава", 300, "г")]),
      { pantryId: "home", localIdx: 0 },
      "fridge",
    );
    const dst = res.pantries[1]!.items;
    expect(dst).toHaveLength(2);
    expect(dst.map((x) => x.qty).sort()).toEqual([2, 300]);
  });
});

describe("дедуп покупки стабільний щодо списання", () => {
  const receipt = (): PantryItem => ({
    name: "Молоко",
    qty: 874,
    unit: "мл",
    notes: null,
    sources: [
      {
        name: "Молоко Яготинське 900 г",
        qty: 874,
        unit: "мл",
        addedAt: "2026-11-20",
      },
    ],
  });

  it("повторний імпорт чека ПІСЛЯ списання не подвоює покупку", () => {
    const first = mergeItems([], [receipt()]);
    const consumed = applyConsumeToPantryItem(first[0]!, 100)!;
    expect(consumed.item!.qty).toBeCloseTo(874 - 97.1, 0);
    const again = mergeItems([consumed.item!], [receipt()]);
    expect(again[0]!.qty).toBe(consumed.item!.qty);
    expect(again[0]!.sources).toHaveLength(1);
    expect(pantrySourcesInvariantHolds(again[0]!)).toBe(true);
  });

  it("isSamePurchaseSource порівнює за початковою кількістю", () => {
    const a: PantryItemSource = {
      name: "Молоко",
      qty: 800,
      originalQty: 900,
      unit: "мл",
      addedAt: "2026-11-20",
    };
    const b: PantryItemSource = { ...a, qty: 900, originalQty: null };
    expect(isSamePurchaseSource(a, b)).toBe(true);
  });

  it("ручне доливання одного й того самого рядка двічі сумується (немає варіантів → проста сума)", () => {
    const once = mergeItems([], [it_("Молоко", 500, "мл")]);
    const twice = mergeItems(once, [it_("Молоко", 500, "мл")]);
    expect(twice[0]).toMatchObject({ qty: 1000, unit: "мл" });
  });

  it("ручне доливання поверх позиції з варіантами теж не дедупиться", () => {
    const withReceipt = mergeItems([], [receipt()]);
    const a = mergeItems(withReceipt, [it_("Молоко", 200, "мл")]);
    const b = mergeItems(a, [it_("Молоко", 200, "мл")]);
    expect(b[0]!.qty).toBe(874 + 400);
    expect(pantrySourcesInvariantHolds(b[0]!)).toBe(true);
  });
});

describe("applyConsumeToPantryItem: недобір і нормалізація", () => {
  it("віддає shortfall, коли списують більше, ніж є (без варіантів)", () => {
    const res = applyConsumeToPantryItem(it_("Гречка", 150, "г"), 500)!;
    expect(res.item).toBeNull();
    expect(res.shortfall).toBe(350);
    expect(res.shortfallGrams).toBe(350);
  });

  it("віддає shortfall з варіантів", () => {
    const item: PantryItem = {
      name: "Гречка",
      qty: 150,
      unit: "г",
      notes: null,
      sources: [{ name: "Гречка", qty: 150, unit: "г", addedAt: null }],
    };
    const res = applyConsumeToPantryItem(item, 500)!;
    expect(res.item).toBeNull();
    expect(res.shortfall).toBe(350);
  });

  it("без недобору поле shortfall відсутнє", () => {
    const res = applyConsumeToPantryItem(it_("Гречка", 500, "г"), 100)!;
    expect(res.shortfall).toBeUndefined();
  });

  it("варіант з NaN не блокує списання решти", () => {
    const sources: PantryItemSource[] = [
      { name: "A", qty: Number.NaN, unit: "г", addedAt: null },
      { name: "B", qty: 500, unit: "г", addedAt: null },
    ];
    const out = consumeFromSources(sources, 200);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: "B", qty: 300 });
  });

  it("«л» з варіантами в мл: списання рахується в мл", () => {
    const item: PantryItem = {
      name: "Вода",
      qty: 1000,
      unit: "л",
      notes: null,
      sources: [{ name: "Вода", qty: 1000, unit: "мл", addedAt: null }],
    };
    const res = applyConsumeToPantryItem(item, 200)!;
    expect(res.item).toMatchObject({ qty: 800, unit: "мл" });
    expect(res.deducted).toBe(200);
    expect(res.unit).toBe("мл");
  });
});

describe("derivePantryQty: порядок і одиниці", () => {
  let n = 0;
  const ev = (over: Partial<PantryEvent>): PantryEvent => {
    n += 1;
    return {
      id: `e${String(n).padStart(3, "0")}`,
      pantryId: "home",
      itemId: null,
      itemKey: "молоко",
      kind: "replenish",
      deltaQty: null,
      absQty: null,
      unit: "г",
      source: "manual",
      mealId: null,
      occurredAt: "2026-07-01T10:00:00Z",
      deletedAt: null,
      ...over,
    };
  };

  it("сортує за моментом, а не за рядком (Z vs .500Z)", () => {
    // Рядково «…10:00:00.500Z» < «…10:00:00Z», хоча момент пізніший.
    const total = derivePantryQty([
      ev({
        kind: "adjust",
        absQty: 100,
        occurredAt: "2026-07-01T10:00:00.500Z",
      }),
      ev({
        kind: "consume",
        deltaQty: -30,
        occurredAt: "2026-07-01T10:00:00Z",
      }),
    ]);
    // consume (раніше за чекпойнт) не впливає: залишок = чекпойнт.
    expect(total).toBe(100);
  });

  it("враховує зсув часового поясу", () => {
    const total = derivePantryQty([
      ev({
        kind: "adjust",
        absQty: 100,
        occurredAt: "2026-07-01T12:00:00+02:00", // 10:00Z
      }),
      ev({
        kind: "consume",
        deltaQty: -30,
        occurredAt: "2026-07-01T10:30:00Z", // пізніше
      }),
    ]);
    expect(total).toBe(70);
  });

  it("«гр» і «г» — та сама одиниця", () => {
    expect(
      derivePantryQty([
        ev({ kind: "adjust", absQty: 100, unit: "г" }),
        ev({
          kind: "consume",
          deltaQty: -10,
          unit: "гр",
          occurredAt: "2026-07-01T11:00:00Z",
        }),
      ]),
    ).toBe(90);
  });

  it("«кг» і «г» конвертуються в межах виміру, «шт» — null", () => {
    const base = ev({ kind: "adjust", absQty: 2, unit: "кг" });
    expect(
      derivePantryQty([
        base,
        ev({
          kind: "consume",
          deltaQty: -500,
          unit: "г",
          occurredAt: "2026-07-01T11:00:00Z",
        }),
      ]),
    ).toBe(1.5);
    expect(
      derivePantryQty([
        base,
        ev({
          kind: "consume",
          deltaQty: -1,
          unit: "шт",
          occurredAt: "2026-07-01T11:00:00Z",
        }),
      ]),
    ).toBeNull();
  });
});

describe("normalizePantries: санітизація qty і варіантів", () => {
  const norm = (items: unknown[]) =>
    normalizePantries([{ id: "home", name: "Комора", items }])[0]!.items;

  it("qty: '' → null, '1,5' → 1.5, відʼємне → null", () => {
    const [a, b, c] = norm([
      { name: "a", qty: "", unit: "кг" },
      { name: "b", qty: "1,5", unit: "кг" },
      { name: "c", qty: -3, unit: "кг" },
    ]);
    expect(a!.qty).toBeNull();
    expect(b!.qty).toBe(1.5);
    expect(c!.qty).toBeNull();
  });

  it("packGrams і originalQty переживають нормалізацію", () => {
    const [it0] = norm([
      {
        name: "Молоко",
        qty: 874,
        unit: "мл",
        sources: [
          {
            name: "Молоко 900 г",
            qty: 874,
            unit: "мл",
            addedAt: "2026-11-20",
            packGrams: 900,
            originalQty: 900,
          },
        ],
      },
    ]);
    expect(it0!.sources![0]).toMatchObject({
      packGrams: 900,
      originalQty: 900,
    });
  });

  it("після викидання битого варіанта qty позиції перераховується", () => {
    const [it0] = norm([
      {
        name: "Молоко",
        qty: 1274,
        unit: "мл",
        sources: [
          { name: "A", qty: 874, unit: "мл", addedAt: null },
          { name: "B", qty: "сміття", unit: "мл", addedAt: null },
        ],
      },
    ]);
    expect(it0).toMatchObject({ qty: 874, unit: "мл" });
    expect(pantrySourcesInvariantHolds(it0!)).toBe(true);
  });
});

describe("lookup-таблиці не підхоплюють прототип", () => {
  it("«constructor» як назва/одиниця не дає NaN", () => {
    expect(knownDensityGPerMl("constructor")).toBeNull();
    expect(densityFor("constructor")).toBe(1);
    expect(pieceWeightFor("constructor")).toBe(100);
    expect(unitDimension("constructor")).toBeNull();
    expect(isPantryItemLowStock({ qty: 1, unit: "constructor" })).toBe(false);
  });

  it("low-stock нормалізує одиницю («гр» → «г»)", () => {
    expect(isPantryItemLowStock({ qty: 50, unit: "гр" })).toBe(true);
    expect(isPantryItemLowStock({ qty: 0.1, unit: "літр" })).toBe(true);
  });
});

describe("movePantryItem: позиція без кількості й кількість без одиниці", () => {
  const mk = (src: PantryItem, dst: PantryItem[]): Pantry[] => [
    { id: "home", name: "Комора", items: [src], text: "" },
    { id: "fridge", name: "Холодильник", items: dst, text: "" },
  ];
  const move = (src: PantryItem, dst: PantryItem[]) =>
    movePantryItem(mk(src, dst), { pantryId: "home", localIdx: 0 }, "fridge")
      .pantries[1]!.items;

  it("гола «огірок» у місце з «огірок 300 г»: ціль без змін, нічого не додано", () => {
    const dst = move(it_("огірок", null, null), [it_("огірок", 300, "г")]);
    expect(dst).toEqual([it_("огірок", 300, "г")]);
  });

  it("гола «огірок» у місце з «огірок 4 шт» НЕ дає 5 шт", () => {
    const dst = move(it_("огірок", null, null), [it_("огірок", 4, "шт")]);
    expect(dst).toHaveLength(1);
    expect(dst[0]).toMatchObject({ qty: 4, unit: "шт" });
  });

  it("гола позиція в місце без такої просто переїжджає", () => {
    const dst = move(it_("огірок", null, null), []);
    expect(dst).toHaveLength(1);
    expect(dst[0]).toMatchObject({ name: "огірок", qty: null });
  });

  it("«кава 2» без одиниці в місце з «кава 300 г» їде окремим рядком", () => {
    const dst = move(it_("кава", 2, null), [it_("кава", 300, "г")]);
    expect(dst).toHaveLength(2);
    expect(dst.map((x) => x.qty).sort()).toEqual([2, 300]);
  });
});

describe("derivePantryQty: компаратор транзитивний", () => {
  const e = (id: string, occurredAt: string, over: Partial<PantryEvent>) =>
    ({
      id,
      pantryId: "home",
      itemId: null,
      itemKey: "м",
      kind: "consume",
      deltaQty: null,
      absQty: null,
      unit: "г",
      source: "manual",
      mealId: null,
      occurredAt,
      deletedAt: null,
      ...over,
    }) satisfies PantryEvent;

  it("нерозбірлива мітка стабільно йде після розбірливих, у будь-якому порядку входу", () => {
    const evs = [
      e("c", "2026-07-01T10:00:00Z", { kind: "adjust", absQty: 100 }),
      e("a", "не-дата", { deltaQty: -1 }),
      e("b", "2026-07-01T11:00:00Z", { deltaQty: -10 }),
    ];
    const asc = sortPantryEvents(evs).map((x) => x.id);
    const desc = sortPantryEvents([...evs].reverse()).map((x) => x.id);
    expect(asc).toEqual(["c", "b", "a"]);
    expect(desc).toEqual(asc);
  });

  it("мітка без зсуву — UTC, а не локальний пояс", () => {
    const evs = [
      e("x", "2026-07-01T10:00:00", { kind: "adjust", absQty: 50 }),
      e("y", "2026-07-01T10:00:00Z", { deltaQty: -5 }),
    ];
    // Однаковий момент → тай-брейк за id: x (чекпойнт) перед y.
    expect(derivePantryQty(evs)).toBe(45);
  });
});

describe("дедуп повторного імпорту: старі варіанти без originalQty (відоме обмеження)", () => {
  it("ХАРАКТЕРИСТИКА: варіант, списаний ДО появи originalQty, подвоюється при реімпорті", () => {
    // Дані зі старого сховища: частково списано (900 → 800), originalQty
    // ніколи не записувався. Ключ рахується з поточного qty, тож той самий
    // чек видається за нову покупку. Виправити без джерела правди про
    // початкову кількість неможливо; дані нові списання вже несуть
    // originalQty (тест вище). Якщо поведінка зміниться — оновіть тест
    // свідомо, а не «полагодьте» його.
    const legacy: PantryItem = {
      name: "Молоко",
      qty: 800,
      unit: "мл",
      notes: null,
      sources: [
        {
          name: "Молоко Яготинське",
          qty: 800,
          unit: "мл",
          addedAt: "2026-11-20",
        },
      ],
    };
    const receipt: PantryItem = {
      name: "Молоко",
      qty: 900,
      unit: "мл",
      notes: null,
      sources: [
        {
          name: "Молоко Яготинське",
          qty: 900,
          unit: "мл",
          addedAt: "2026-11-20",
        },
      ],
    };
    const [r] = mergeItems([legacy], [receipt]);
    expect(r!.qty).toBe(1700);
  });
});
