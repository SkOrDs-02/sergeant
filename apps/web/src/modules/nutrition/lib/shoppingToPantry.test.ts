import { describe, expect, it } from "vitest";
import { shoppingItemToPantryItem } from "./shoppingToPantry";

describe("shoppingItemToPantryItem", () => {
  it("несе кількість з окремого поля quantity («1 кг»)", () => {
    expect(
      shoppingItemToPantryItem({ name: "Картопля", quantity: "1 кг" }),
    ).toMatchObject({ name: "Картопля", qty: 1, unit: "кг" });
  });

  it("літри теж не губляться", () => {
    expect(
      shoppingItemToPantryItem({ name: "Молоко", quantity: "2 л" }),
    ).toMatchObject({ qty: 2, unit: "л" });
  });

  it("голе число ≥ порога лишається неоднозначним («Нутелла 350»)", () => {
    const item = shoppingItemToPantryItem({ name: "Нутелла", quantity: "350" });
    expect(item.ambiguousQty).toBe(true);
    expect(item.qty).toBe(350);
  });

  it("без кількості - гола назва", () => {
    expect(shoppingItemToPantryItem({ name: "Сіль", quantity: "" })).toEqual({
      name: "Сіль",
      qty: null,
      unit: null,
      notes: null,
    });
  });

  it("назва з комою не ламає розбір кількості", () => {
    const item = shoppingItemToPantryItem({
      name: "Борошно, пшеничне",
      quantity: "1 кг",
    });
    expect(item).toMatchObject({
      name: "Борошно, пшеничне",
      qty: 1,
      unit: "кг",
    });
  });
  describe("ручна позиція: кількість у назві, quantity порожнє", () => {
    it("«Сир 300 г» → Сир, 300 г", () => {
      expect(
        shoppingItemToPantryItem({ name: "Сир 300 г", quantity: "" }),
      ).toMatchObject({
        name: "Сир",
        qty: 300,
        unit: "г",
      });
    });

    it("«Нутелла 350» і «Кефір 500» неоднозначні", () => {
      for (const [raw, name, qty] of [
        ["Нутелла 350", "Нутелла", 350],
        ["Кефір 500", "Кефір", 500],
      ] as const) {
        expect(
          shoppingItemToPantryItem({ name: raw, quantity: "" }),
        ).toMatchObject({ name, qty, ambiguousQty: true });
      }
    });

    it("«Йогурт 2» → 2 шт без питання", () => {
      const item = shoppingItemToPantryItem({ name: "Йогурт 2", quantity: "" });
      expect(item).toMatchObject({ name: "Йогурт", qty: 2, unit: "шт" });
      expect(item.ambiguousQty).toBeUndefined();
    });

    it("назва з комою лишається цілою назвою", () => {
      expect(
        shoppingItemToPantryItem({ name: "Борошно, пшеничне", quantity: "" }),
      ).toMatchObject({ name: "Борошно, пшеничне", qty: null });
    });
  });
});
