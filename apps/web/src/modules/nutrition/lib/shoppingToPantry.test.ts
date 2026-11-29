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
});
