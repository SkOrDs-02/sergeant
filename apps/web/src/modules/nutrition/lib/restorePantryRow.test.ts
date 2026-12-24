import { describe, expect, it } from "vitest";
import type { Pantry, PlacedPantryItem } from "@sergeant/nutrition-domain";
import { restorePantryRow } from "./restorePantryRow";

const source = { product: "Молоко 2,5%", qty: 1000, unit: "г" };
const before = {
  id: "a",
  name: "Молоко",
  qty: 1000,
  unit: "г",
  sources: [source],
  pantryId: "home",
  localIdx: 0,
} as unknown as PlacedPantryItem;
const halved = { id: "a", name: "Молоко", qty: 500, unit: "г", sources: null };
const other = { id: "b", name: "Сир", qty: 200, unit: "г" };
const state = (home: unknown[], fridge: unknown[]) =>
  [
    { id: "home", name: "Дім", items: home, text: "" },
    { id: "fridge", name: "Холодильник", items: fridge, text: "" },
  ] as unknown as Pantry[];

describe("restorePantryRow", () => {
  it("повертає кількість і розклад за покупками, сусіда не чіпає", () => {
    const res = restorePantryRow(state([other, halved], []), before)!;
    expect(res.pantries[0]!.items).toEqual([
      other,
      { id: "a", name: "Молоко", qty: 1000, unit: "г", sources: [source] },
    ]);
  });

  it("повертає рядок у старе місце, якщо його ще й переселили", () => {
    const res = restorePantryRow(state([other], [halved]), before)!;
    expect(res.movedFrom).toBe("fridge");
    expect(res.pantries[0]!.items).toHaveLength(2);
    expect(res.pantries[1]!.items).toEqual([]);
  });

  it("не воскрешає рядок, який уже прибрали", () => {
    expect(restorePantryRow(state([other], []), before)).toBeNull();
  });

  it("відкат видалення вставляє рядок на його місце, а не доливає в тезку", () => {
    const twin = { id: "c", name: "Молоко", qty: 300, unit: "г" };
    const res = restorePantryRow(state([other], [twin]), before, true)!;
    expect(res.home).toBe("home");
    expect(res.pantries[0]!.items!.map((x) => x.id)).toEqual(["a", "b"]);
    expect(res.pantries[1]!.items).toEqual([twin]);
  });
});
