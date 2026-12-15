/**
 * Стрес- і property-тести комори: журнал (ADR-0077), одиниці, списання,
 * злиття позицій і віднімання комори від списку покупок.
 */
import { describe, expect, it } from "vitest";

import { mergeItems } from "./mergeItems.js";
import { applyConsumeToPantryItem, gramsToUnitQty } from "./pantryConsume.js";
import { derivePantryQty, type PantryEvent } from "./pantryLedger.js";
import {
  consumeFromSourcesDetailed,
  itemQtyInBase,
  mergeSources,
  sourcesTotal,
} from "./pantrySources.js";
import {
  canonicalFoodKey,
  displayFoodName,
  normalizeUnit,
  type PantryItem,
} from "./pantryTextParser.js";
import type { ShoppingList } from "./shoppingList.js";
import {
  applyPantryToShoppingList,
  parseQuantity,
} from "./shoppingListPantryMath.js";
import { forAll, mulberry32, pick, type Rng } from "./stressKit.testkit.js";
import {
  fromBaseToUnit,
  pantryQtyNatural,
  receiptQtyToBase,
  toBase,
} from "./units.js";

/** Лог-рівномірне від 1e-6 до 1e9: ловить і крихти, і промислові обсяги. */
const logUniform = (r: Rng): number => 10 ** (r() * 15 - 6);
const close = (a: number, b: number, rel: number, abs: number): boolean =>
  Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));
const stamp = (i: number): string =>
  `2026-01-02T00:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`;

let seq = 0;
function ev(p: Partial<PantryEvent> & Pick<PantryEvent, "kind">): PantryEvent {
  seq += 1;
  return {
    id: `e${seq}`,
    pantryId: "home",
    itemId: null,
    itemKey: "k",
    deltaQty: null,
    absQty: null,
    unit: "г",
    source: "manual",
    mealId: null,
    occurredAt: "2026-01-01T00:00:00Z",
    deletedAt: null,
    ...p,
  };
}

// Однакові миті в різних форматах: ловить тайбрейк і порівняння за рядком.
const STAMPS = [
  "2026-03-01T10:00:00Z",
  "2026-03-01T10:00:00.000Z",
  "2026-03-01T12:00:00+02:00",
  "2026-03-01T10:00:00.500Z",
  "2026-03-01T10:00",
  "2026-03-02T00:00:00Z",
];

function genEvents(r: Rng): PantryEvent[] {
  return Array.from({ length: Math.floor(r() * 12) }, (_, i) => {
    const kind = pick(r, [
      "consume",
      "replenish",
      "adjust",
      "initial",
    ] as const);
    const isCheckpoint = kind === "adjust" || kind === "initial";
    const num = Math.round((r() * 2000 - 500) * 1000) / 1000;
    return ev({
      id: `g${i}`,
      kind,
      deltaQty: isCheckpoint ? null : r() < 0.05 ? Number.NaN : num,
      absQty: isCheckpoint ? num : null,
      unit: pick(r, ["г", "кг", "гр", "Кг", null, "мл", "шт"]),
      occurredAt: pick(r, STAMPS),
      deletedAt: r() < 0.1 ? "2026-04-01T00:00:00Z" : null,
    });
  });
}

function shuffle<T>(r: Rng, xs: readonly T[]): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

describe("derivePantryQty", () => {
  it("порядок масиву не має значення, навіть при однакових митах", () => {
    const r2 = mulberry32(7);
    forAll("перемішування", 1, genEvents, (events) => {
      const base = derivePantryQty(events);
      for (let k = 0; k < 4; k += 1) {
        expect(derivePantryQty(shuffle(r2, events))).toBe(base);
      }
    });
  });

  it("без чекпойнта результат null, скільки б дельт не було", () => {
    forAll(
      "без чекпойнта",
      2,
      (r) => Array.from({ length: Math.floor(r() * 10) }, () => r() * 100 - 50),
      (deltas) => {
        const events = deltas.map((d, i) =>
          ev({ kind: "replenish", deltaQty: d, occurredAt: stamp(i) }),
        );
        expect(derivePantryQty(events)).toBeNull();
      },
    );
  });

  it("залишок не обрізається нулем: чекпойнт + дельти = алгебраїчна сума", () => {
    forAll(
      "без обрізання",
      3,
      (r) => ({
        abs: Math.round(r() * 1000) / 10,
        deltas: Array.from(
          { length: 1 + Math.floor(r() * 8) },
          () => Math.round((r() * 400 - 300) * 10) / 10,
        ),
      }),
      ({ abs, deltas }) => {
        const events = [
          ev({ kind: "initial", absQty: abs }),
          ...deltas.map((d, i) =>
            ev({
              kind: d < 0 ? "consume" : "replenish",
              deltaQty: d,
              occurredAt: stamp(i),
            }),
          ),
        ];
        const expected = abs + deltas.reduce((s, d) => s + d, 0);
        expect(close(derivePantryQty(events)!, expected, 1e-9, 1e-5)).toBe(
          true,
        );
      },
    );
  });

  it("пара consume(x)+replenish(x) після чекпойнта не змінює залишок", () => {
    forAll(
      "парна дельта",
      4,
      (r) => ({ abs: logUniform(r), x: logUniform(r) / 1e3 }),
      ({ abs, x }) => {
        const base = [ev({ kind: "initial", absQty: abs })];
        const pair = [
          ev({ kind: "consume", deltaQty: -x, occurredAt: stamp(1) }),
          ev({ kind: "replenish", deltaQty: x, occurredAt: stamp(2) }),
        ];
        const got = derivePantryQty([...base, ...pair])!;
        expect(close(got, derivePantryQty(base)!, 1e-9, 1e-5)).toBe(true);
      },
    );
  });

  it("5000 дельт по 0.1 не накопичують видимий float-шум", () => {
    const events = [ev({ kind: "initial", absQty: 10 })];
    for (let i = 0; i < 5000; i += 1) {
      const up = i % 2 === 0;
      events.push(
        ev({
          kind: up ? "replenish" : "consume",
          deltaQty: up ? 0.1 : -0.1,
          occurredAt: stamp(i),
        }),
      );
    }
    expect(derivePantryQty(events)).toBe(10);
    const onlyUp = events.map((e, i) =>
      i === 0 ? e : { ...e, kind: "replenish" as const, deltaQty: 0.1 },
    );
    expect(derivePantryQty(onlyUp)).toBe(510);
  });

  it("дельти в г поверх чекпойнта в кг дають суму в кг", () => {
    forAll(
      "кг + г",
      5,
      (r) => ({
        kg: Math.round(r() * 5000) / 100,
        g: Math.round(r() * 1e4) / 10,
      }),
      ({ kg, g }) => {
        const events = [
          ev({ kind: "initial", absQty: kg, unit: "кг" }),
          ev({ kind: "replenish", deltaQty: g, occurredAt: stamp(1) }),
        ];
        expect(close(derivePantryQty(events)!, kg + g / 1000, 1e-9, 1e-6)).toBe(
          true,
        );
      },
    );
  });

  it("різні виміри дають null, ретрагований чекпойнт відкочується на попередній", () => {
    for (const [a, b] of [
      ["г", "мл"],
      ["мл", "шт"],
      ["шт", "г"],
    ]) {
      const events = [
        ev({ kind: "initial", absQty: 5, unit: a! }),
        ev({ kind: "consume", deltaQty: -1, unit: b!, occurredAt: stamp(1) }),
      ];
      expect(derivePantryQty(events), `${a} vs ${b}`).toBeNull();
    }
    const first = ev({ kind: "initial", absQty: 3 });
    const second = ev({
      kind: "adjust",
      absQty: 9,
      occurredAt: stamp(1),
      deletedAt: "2026-01-03T00:00:00Z",
    });
    expect(derivePantryQty([first, second])).toBe(3);
    expect(derivePantryQty([{ ...first, deletedAt: "x" }, second])).toBeNull();
  });
});

describe("одиниці", () => {
  const KNOWN = ["г", "кг", "мл", "л", "шт"];

  it("fromBaseToUnit(toBase(x, u), u) ≈ x для 1e-6..1e9, toBase монотонна", () => {
    forAll(
      "round-trip",
      6,
      (r) => ({ a: logUniform(r), b: logUniform(r), u: pick(r, KNOWN) }),
      ({ a, b, u }) => {
        expect(close(fromBaseToUnit(toBase(a, u)!.base, u), a, 1e-12, 0)).toBe(
          true,
        );
        const [lo, hi] = a < b ? [a, b] : [b, a];
        expect(toBase(lo, u)!.base).toBeLessThanOrEqual(toBase(hi, u)!.base);
      },
    );
  });

  it("normalizeUnit: регістр, пробіли й крапка не міняють результат", () => {
    for (const raw of ["г", "гр", "кг", "мл", "л", "шт", "уп", "kg", "ML"]) {
      expect(normalizeUnit(`  ${raw.toUpperCase()}. `)).toBe(
        normalizeUnit(raw),
      );
    }
    for (const junk of [null, 0, NaN, {}, [], "\u0000", "%", "2,5%"]) {
      expect(() => normalizeUnit(junk)).not.toThrow();
    }
  });

  it("публічні функції не віддають NaN/Infinity на брудному вході", () => {
    const qtys = [
      NaN,
      Infinity,
      -Infinity,
      -5,
      0,
      "12",
      "abc",
      null,
      undefined,
    ];
    const units = [
      "г",
      "кг",
      "мл",
      "л",
      "шт",
      "уп",
      "",
      null,
      undefined,
      "xyz",
    ];
    for (const q of qtys as number[]) {
      for (const u of units as string[]) {
        const item = { name: "молоко", qty: q, unit: u, notes: null };
        const out = [
          gramsToUnitQty(q, u, "молоко"),
          receiptQtyToBase(q, u, "молоко")?.qty,
          pantryQtyNatural(q, u)?.value,
          itemQtyInBase(item)?.qty,
          applyConsumeToPantryItem(item, 100)?.deducted,
        ];
        for (const v of out) {
          if (v != null) expect(Number.isFinite(v), `${q} ${u}`).toBe(true);
        }
      }
    }
  });
});

const NAMES = ["Сир", "рис", "Гречка", "Цукор"]; // без записів у таблицях густини й ваги штуки
const genItem = (r: Rng): PantryItem => ({
  name: pick(r, NAMES),
  qty: Math.round(logUniform(r) * 1000) / 1000 || 0.001,
  unit: pick(r, ["г", "кг", "мл", "л", "шт"]),
  notes: null,
});

describe("applyConsumeToPantryItem", () => {
  it("залишок + deducted - shortfall = початкове, без варіантів і з ними", () => {
    forAll(
      "збереження",
      8,
      (r) => {
        const parts = Array.from(
          { length: 1 + Math.floor(r() * 4) },
          (_, i) => ({
            name: `Сир ${i}`,
            qty: Math.round(r() * 5000) / 10 + 1,
            unit: "г",
            addedAt: `2026-01-0${i + 1}`,
          }),
        );
        const withSources = r() < 0.5;
        const total =
          Math.round(parts.reduce((s, p) => s + p.qty, 0) * 1000) / 1000;
        const plain = { ...genItem(r), qty: Math.round(r() * 5e4) / 10 + 0.1 };
        const item: PantryItem = withSources
          ? { name: "Сир", qty: total, unit: "г", notes: null, sources: parts }
          : plain;
        return { item, g: Math.round(r() * 3e4) / 10 + 0.5 };
      },
      ({ item, g }) => {
        const res = applyConsumeToPantryItem(item, g);
        if (res == null) return;
        const before = Number(item.qty);
        const left = res.item ? (res.item.qty as number) : 0;
        if (res.item) {
          expect(left).toBeGreaterThan(0);
          for (const s of res.item.sources ?? [])
            expect(s.qty).toBeGreaterThan(0);
        }
        const gap = left + res.deducted - (res.shortfall ?? 0) - before;
        expect(Math.abs(gap)).toBeLessThanOrEqual(5e-3 + 1e-9 * before);
      },
    );
  });
});

describe("варіанти покупок", () => {
  it("повторний імпорт (до стелі 10) не змінює позицію, списання зберігає суму", () => {
    forAll(
      "варіанти",
      12,
      (r) => ({
        src: Array.from({ length: 1 + Math.floor(r() * 9) }, () => ({
          name: `Мол ${Math.floor(r() * 5)}`,
          qty: Math.round(r() * 9000) / 10 + 1,
          unit: "мл",
          addedAt: `2026-01-0${1 + Math.floor(r() * 5)}`,
        })),
        take: r() * 1.3,
      }),
      ({ src, take }) => {
        const once = mergeSources([], src, "Молоко");
        expect(mergeSources(once, src, "Молоко")).toEqual(once);
        const total = sourcesTotal(once);
        const item: PantryItem = {
          name: "Молоко",
          qty: total,
          unit: "мл",
          notes: null,
          sources: once,
        };
        expect(Number(mergeItems([item], [item])[0]!.qty)).toBeCloseTo(
          total,
          6,
        );
        const want = Math.round(take * total * 100) / 100;
        const res = consumeFromSourcesDetailed(once, want, null);
        const gap = total - sourcesTotal(res.sources) + res.shortfall - want;
        expect(Math.abs(gap)).toBeLessThanOrEqual(0.002 * src.length);
      },
    );
  });
});

describe("mergeItems", () => {
  const sumBase = (items: readonly PantryItem[], key: string): number =>
    items
      .filter((x) => canonicalFoodKey(x.name) === key)
      .reduce(
        (s, x) => s + toBase(Number(x.qty), normalizeUnit(x.unit)!)!.base,
        0,
      );

  it("сума мас по ключу після злиття дорівнює сумі вхідних", () => {
    forAll(
      "сума мас",
      10,
      (r) =>
        Array.from({ length: 1 + Math.floor(r() * 8) }, (): PantryItem => ({
          name: pick(r, ["Сир", "сир", " СИР ", "Рис"]),
          qty: Math.round(r() * 5000) / 10 + 0.1,
          unit: pick(r, ["г", "кг"]),
          notes: null,
        })),
      (incoming) => {
        const out = mergeItems([], incoming);
        for (const key of ["сир", "рис"]) {
          // Позиція в кг округлюється до 1 г (roundBase на одиниці позиції).
          const tol = 0.6 * incoming.length;
          expect(
            close(sumBase(out, key), sumBase(incoming, key), 1e-9, tol),
          ).toBe(true);
        }
        expect(new Set(out.map((x) => canonicalFoodKey(x.name))).size).toBe(
          out.length,
        );
      },
    );
  });

  it("від'ємна кількість у вході (повернення в чеку) не віднімає з комори", () => {
    const old = [{ name: "Цукор", qty: 100, unit: "г", notes: null }];
    const out = mergeItems(old, [
      { name: "Цукор", qty: -500, unit: "г", notes: null },
    ]);
    expect(Number(out[0]?.qty)).toBe(100);
  });

  it("назви, що різняться лише апострофом, дають один ключ", () => {
    const names = ["Мʼясо", "М'ясо", "М’ясо", "м`ясо"];
    expect(new Set(names.map(canonicalFoodKey))).toEqual(new Set(["мʼясо"]));
  });

  it("лапки навколо слова не стають апострофом, показ назви не міняється", () => {
    expect(canonicalFoodKey("Сир 'Комо'")).toBe("сир 'комо'");
    expect(displayFoodName("М’ясо")).toBe("М’ясо");
  });
});

describe("applyPantryToShoppingList", () => {
  const ITEMS = ["Сир", "сир", "Рис", "Цукор"];
  const UNITS = ["г", "кг", "мл", "л", "шт"];

  it("кожна позиція рівно раз, залишок додатний, скінченний і не більший за потребу", () => {
    forAll(
      "потрібно мінус є",
      11,
      (r) => {
        const items = Array.from(
          { length: 1 + Math.floor(r() * 5) },
          (_, i) => ({
            id: `i${i}`,
            name: pick(r, ITEMS),
            quantity: `${Math.round(logUniform(r) * 100) / 100} ${pick(r, UNITS)}`,
            note: "",
            checked: false,
            source: pick(r, ["ai", "manual"] as const),
          }),
        );
        const pantry = Array.from({ length: Math.floor(r() * 4) }, () =>
          genItem(r),
        );
        return { items, pantry };
      },
      ({ items, pantry }) => {
        const list: ShoppingList = { categories: [{ name: "Все", items }] };
        const out = applyPantryToShoppingList(list, pantry);
        const all = [...out.categories.flatMap((c) => c.items), ...out.athome];
        expect(all.map((x) => x.id).sort()).toEqual(
          items.map((x) => x.id).sort(),
        );
        for (const it of all) {
          const need = parseQuantity(
            items.find((x) => x.id === it.id)!.quantity,
          )!;
          const q = parseQuantity(it.quantity);
          expect(it.calcNote).not.toMatch(/NaN|Infinity|undefined/);
          if (!q) continue;
          const left = toBase(q.value, q.unit)!.base;
          const orig = toBase(need.value, need.unit)!.base;
          // Допуск: половина кроку показу (до 10 г для кг/л).
          expect(left).toBeLessThanOrEqual(orig * (1 + 1e-9) + 10);
        }
      },
    );
  });
});
