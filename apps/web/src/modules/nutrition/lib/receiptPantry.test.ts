/**
 * `receiptPantry.ts`: адаптер позицій чека Фініка, зіставлення зі списком
 * покупок, запис у комору і захист від повторного застосування.
 */
import {
  getReceiptDraft,
  getReceiptResult,
  saveReceiptDraft,
} from "./receiptPantryHistory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pantry } from "@sergeant/nutrition-domain";

const state = vi.hoisted(() => ({
  pantries: [] as unknown[],
  shopping: { categories: [] as unknown[] },
  persistPantries: vi.fn(() => true),
  persistShoppingList: vi.fn(() => true),
  events: [] as unknown[],
}));

vi.mock("./nutritionStorage", () => ({
  loadPantries: () => state.pantries,
  loadActivePantryId: () => "home",
  persistPantries: state.persistPantries,
  appendNutritionPantryEvent: (e: unknown) => state.events.push(e),
}));
vi.mock("./shoppingListStorage", () => ({
  loadShoppingList: () => state.shopping,
  persistShoppingList: state.persistShoppingList,
}));

import {
  applyReceiptToPantry,
  buildReceiptPantryRows,
  countEdibleReceiptItems,
  findShoppingMatches,
  isReceiptPantryApplied,
  markReceiptPantryApplied,
  receiptItemsToRows,
  type FinykReceiptItemLike,
} from "./receiptPantry";

const emptyPantry = (): Pantry[] => [
  { id: "home", name: "Комора", items: [], text: "" },
];

const items: FinykReceiptItemLike[] = [
  { id: 1, name: "Молоко Яготинське 2,6% 900г", qty: 2, priceKopiykas: 5000 },
  { id: 2, name: "Пральний порошок Persil", qty: 1, priceKopiykas: 20000 },
  { id: 3, name: "Банани", qty: 0.74, priceKopiykas: 3000 },
];

beforeEach(() => {
  state.pantries = emptyPantry();
  state.shopping = { categories: [] };
  state.events = [];
  state.persistPantries.mockClear();
  state.persistShoppingList.mockClear();
  localStorage.clear();
});

describe("receiptItemsToRows", () => {
  it("ціле qty - шт, дробове - кг", () => {
    const rows = receiptItemsToRows(items);
    expect(rows.map((r) => r.unit)).toEqual(["шт", "шт", "кг"]);
    expect(rows[0]?.pantryClaimedAt).toBeNull();
  });
});

describe("countEdibleReceiptItems", () => {
  it("хімія не рахується їжею", () => {
    expect(countEdibleReceiptItems(items)).toBe(2);
    expect(countEdibleReceiptItems([items[1] as FinykReceiptItemLike])).toBe(0);
  });
});

describe("позначка застосованого чека", () => {
  it("спершу не застосований, після позначки - так", () => {
    expect(isReceiptPantryApplied(7)).toBe(false);
    markReceiptPantryApplied(7);
    expect(isReceiptPantryApplied(7)).toBe(true);
    expect(isReceiptPantryApplied(8)).toBe(false);
  });
});

describe("applyReceiptToPantry", () => {
  it("пише їстівне, закреслює збіг зі списку і ставить позначку", () => {
    state.shopping = {
      categories: [
        {
          name: "Молочне",
          items: [
            {
              id: "s1",
              name: "Молоко",
              quantity: "",
              note: "",
              checked: false,
            },
            { id: "s2", name: "Сир", quantity: "", note: "", checked: false },
          ],
        },
      ],
    };
    const rows = buildReceiptPantryRows({
      items,
      pantries: state.pantries as Pantry[],
    });
    const chosen = rows.filter((r) => r.checked);
    expect(chosen.map((r) => r.item.id)).toEqual([1, 3]);

    const at = "2026-12-03T10:00:00Z";
    const draft = {
      checked: { 1: true, 2: false, 3: true },
      full: { 1: false },
    };
    saveReceiptDraft(5, at, draft);
    expect(getReceiptDraft(5, at)).toEqual(draft);
    expect(getReceiptDraft(5, "інша дата")).toEqual({ checked: {}, full: {} });
    const out = applyReceiptToPantry({
      receiptId: 5,
      purchasedAt: "2026-12-03T10:00:00Z",
      rows: chosen,
      source: "manual",
    });

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.added).toHaveLength(2);
    expect(out.crossedOut).toEqual(["Молоко"]);
    expect(state.persistPantries).toHaveBeenCalledTimes(1);
    expect(state.events.length).toBeGreaterThan(0);
    const saved = state.persistShoppingList.mock.calls[0] as unknown as [
      { categories: { items: { id: string; checked: boolean }[] }[] },
    ];
    const flat = saved[0].categories.flatMap((c) => c.items);
    expect(flat.find((i) => i.id === "s1")?.checked).toBe(true);
    expect(flat.find((i) => i.id === "s2")?.checked).toBe(false);
    expect(isReceiptPantryApplied(5)).toBe(true);
    expect(getReceiptDraft(5, at)).toEqual({ checked: {}, full: {} });
    expect(getReceiptResult(5, at)).toMatchObject({
      added: out.added,
      crossedOut: ["Молоко"],
    });
    for (let repeat = 0; repeat < 2; repeat++) {
      expect(
        applyReceiptToPantry({
          receiptId: 5,
          purchasedAt: at,
          rows: chosen,
          source: "manual",
        }).ok,
      ).toBe(false);
    }
    expect(state.persistPantries).toHaveBeenCalledTimes(1);
    expect(state.persistShoppingList).toHaveBeenCalledTimes(1);
  });

  it("без рядків нічого не пише і позначки не ставить", () => {
    const out = applyReceiptToPantry({
      receiptId: 6,
      purchasedAt: "2026-12-03T10:00:00Z",
      rows: [],
      source: "manual",
    });
    expect(out).toEqual({ ok: false, reason: "nothing" });
    expect(state.persistPantries).not.toHaveBeenCalled();
    expect(isReceiptPantryApplied(6)).toBe(false);
  });

  it("комора ще не гідрована - відмова без позначки", () => {
    state.persistPantries.mockReturnValueOnce(false);
    const rows = buildReceiptPantryRows({
      items,
      pantries: state.pantries as Pantry[],
    }).filter((r) => r.checked);
    const out = applyReceiptToPantry({
      receiptId: 9,
      purchasedAt: "2026-12-03T10:00:00Z",
      rows,
      source: "manual",
    });
    expect(out).toEqual({ ok: false, reason: "stillLoading" });
    expect(isReceiptPantryApplied(9)).toBe(false);
  });
});

describe("findShoppingMatches", () => {
  it("викреслені пункти не пропонуються вдруге", () => {
    state.shopping = {
      categories: [
        {
          name: "Молочне",
          items: [
            { id: "s1", name: "Молоко", quantity: "", note: "", checked: true },
          ],
        },
      ],
    };
    const rows = buildReceiptPantryRows({
      items,
      pantries: state.pantries as Pantry[],
    }).filter((r) => r.checked);
    expect(findShoppingMatches(rows)).toEqual([]);
  });
});
