import { describe, expect, it } from "vitest";
import { applyPantryToShoppingList } from "./shoppingListPantryMath.js";
import type { ShoppingList } from "./shoppingList.js";

const row = (
  id: string,
  name: string,
  quantity: string,
  source: "manual" | "ai",
) => ({ id, name, quantity, note: "", checked: false, source });

const listOf = (items: ReturnType<typeof row>[]): ShoppingList => ({
  categories: [{ name: "К", items }],
});

describe("примітки ручної позиції", () => {
  it.each([
    [400, "г", 0.6, "кг", "1000 г"],
    [0.6, "кг", 400, "г", "1 кг"],
  ])(
    "показує весь запас одного виміру: %s %s і %s %s",
    (firstQty, firstUnit, secondQty, secondUnit, total) => {
      const manual = row("m", "Цукор", "2 кг", "manual");
      const result = applyPantryToShoppingList(listOf([manual]), [
        { name: "цукор", qty: firstQty, unit: firstUnit },
        { name: "цукру", qty: secondQty, unit: secondUnit },
      ]);

      expect(result.categories[0]?.items[0]).toMatchObject({
        id: manual.id,
        quantity: manual.quantity,
        calcNote: `вдома є: цукор ${total}`,
      });
      expect(result.athome).toEqual([]);
    },
  );

  it("зберігає примітку для запасу в упаковках без відомого розміру", () => {
    const result = applyPantryToShoppingList(
      listOf([row("m", "Цукор", "2 кг", "manual")]),
      [{ name: "цукор", qty: 2, unit: "уп" }],
    );

    expect(result.categories[0]?.items[0]?.calcNote).toBe(
      "вдома є: цукор 2 уп",
    );
  });

  it("залишає ручну покупку в списку, коли вдома є продукт без кількості", () => {
    const manual = row("m", "Гречка", "700 г", "manual");
    const result = applyPantryToShoppingList(listOf([manual]), [
      { name: "гречка", qty: null, unit: null },
    ]);

    expect(result.categories[0]?.items[0]).toMatchObject({
      id: manual.id,
      calcNote: "вдома є: гречка",
      quantity: "700 г",
    });
    expect(result.athome).toEqual([]);
  });

  it("показує наявні упаковки, коли їх не можна відняти від грамів", () => {
    const target = row("a", "Цукор", "700 г", "ai");
    const result = applyPantryToShoppingList(listOf([target]), [
      { name: "цукор", qty: 2, unit: "уп" },
    ]);

    expect(result.categories[0]?.items[0]).toMatchObject({
      id: target.id,
      calcNote: "в коморі є 2 уп — звір сам",
      quantity: "700 г",
    });
    expect(result.athome).toEqual([]);
  });

  it("C1: запас уже віднято від згенерованої позиції - примітка не повторює повні 10 шт", () => {
    const r = applyPantryToShoppingList(
      listOf([row("m", "яйця", "", "manual"), row("a", "яйця", "6 шт", "ai")]),
      [{ name: "яйця", qty: 10, unit: "шт" }],
    );
    const manual = r.categories[0]!.items.find((i) => i.id === "m")!;
    expect(manual.calcNote).toBe("вдома є: яйця 4 шт (решту враховано вище)");
  });

  it("C1: запас повністю з'їла згенерована - «вдома є, враховано вище»", () => {
    const r = applyPantryToShoppingList(
      listOf([row("m", "яйця", "", "manual"), row("a", "яйця", "10 шт", "ai")]),
      [{ name: "яйця", qty: 10, unit: "шт" }],
    );
    const manual = r.categories[0]!.items.find((i) => i.id === "m")!;
    expect(manual.calcNote).toBe("вдома є, враховано вище");
  });

  it("C2: кілька вимірів у коморі - примітка згадує всі", () => {
    const r = applyPantryToShoppingList(
      listOf([row("m", "помідор", "", "manual")]),
      [
        { name: "помідор", qty: 4, unit: "шт" },
        { name: "помідор", qty: 500, unit: "г" },
      ],
    );
    const note = r.categories[0]!.items[0]!.calcNote;
    expect(note).toContain("4 шт");
    expect(note).toContain("500 г");
  });

  it("C2: «звір сам» для згенерованої теж перелічує обидва виміри", () => {
    const r = applyPantryToShoppingList(
      listOf([row("a", "помідор", "2 л", "ai")]),
      [
        { name: "помідор", qty: 4, unit: "шт" },
        { name: "помідор", qty: 500, unit: "г" },
      ],
    );
    const note = r.categories[0]!.items[0]!.calcNote;
    expect(note).toContain("4 шт");
    expect(note).toContain("500 г");
  });
});
