import { describe, expect, it } from "vitest";
import {
  parseRecipeIngredient,
  recipeAvailability,
  recipeUsesProduct,
} from "./recipeAvailability.js";

const curd = { name: "Сир кисломолочний 5%", qty: 180, unit: "г" };

describe("parseRecipeIngredient", () => {
  it.each([
    ["Сир, 180 г", "Сир", "180 г"],
    ["180 г сиру", "сиру", "180 г"],
    ["Куряче філе (300 г)", "Куряче філе", "300 г"],
    ["Молоко - 200 мл", "Молоко", "200 мл"],
    ["2 яйця", "яйця", "2 шт"],
    ["Олія, 1 ст. л.", "Олія", ""],
    ["2 зубчики часнику", "часнику", ""],
    ["Сіль за смаком", "Сіль", ""],
    ["Стегно куряче, 200 г", "Стегно куряче", "200 г"],
  ])("%s", (raw, name, quantity) => {
    const out = parseRecipeIngredient(raw);
    expect(out.name.toLowerCase()).toBe(name.toLowerCase());
    expect(out.quantity).toBe(quantity);
  });
});

describe("recipeUsesProduct", () => {
  it("той самий продукт у різних відмінках і порядку слів", () => {
    expect(recipeUsesProduct(["200 г кисломолочного сиру"], curd.name)).toBe(
      true,
    );
    expect(recipeUsesProduct(["2 яйця"], "Яйця")).toBe(true);
  });

  it("схожа назва не є збігом", () => {
    for (const other of ["Сироп, 20 г", "Сир твердий, 100 г", "Сирники, 2 шт"])
      expect(recipeUsesProduct([other], curd.name)).toBe(false);
  });
});

describe("recipeAvailability", () => {
  it("усе є, коли кількості порівняно", () => {
    expect(
      recipeAvailability(
        ["Сир кисломолочний, 150 г", "Яблука, 2 шт", "Сіль за смаком"],
        [curd, { name: "яблука", qty: 3, unit: "шт" }],
      ),
    ).toEqual({ status: "ready", missing: [], check: [] });
  });

  it("бракує рівно різниці, інший сир її не покриває", () => {
    expect(
      recipeAvailability(
        ["Сир кисломолочний, 200 г", "Яйця, 1 шт"],
        [curd, { name: "Сир твердий", qty: 500, unit: "г" }],
      ),
    ).toEqual({
      status: "missing",
      missing: [
        { name: "Сир кисломолочний", quantity: "20 г" },
        { name: "Яйця", quantity: "1 шт" },
      ],
      check: [],
    });
  });

  it("той самий продукт двічі ділить один запас", () => {
    const eggs = [{ name: "Яйця", qty: 3, unit: "шт" }];
    expect(recipeAvailability(["Яйця, 2 шт", "Яйця, 1 шт"], eggs).status).toBe(
      "ready",
    );
    expect(
      recipeAvailability(["Яйця, 2 шт", "Яйця, 2 шт"], eggs),
    ).toMatchObject({ status: "missing", missing: [{ quantity: "1 шт" }] });
  });

  it("«звір», коли кількості не порівняти", () => {
    const pantry = [
      { name: "Яблука", qty: 3, unit: "шт" },
      { name: "Гречка", qty: null, unit: null },
      curd,
    ];
    expect(
      recipeAvailability(
        ["Яблука, 300 г", "Гречка, 100 г", "Сир кисломолочний"],
        pantry,
      ),
    ).toMatchObject({ status: "check", missing: [] });
    expect(recipeAvailability(["Яблука, 300 г"], pantry).check).toEqual([
      "Яблука",
    ]);
  });

  it("продукт без кількості, якого немає вдома, бракує", () => {
    expect(recipeAvailability(["Цибуля"], [])).toMatchObject({
      status: "missing",
      missing: [{ quantity: "" }],
    });
    expect(
      recipeAvailability(["Яйця, 2 шт"], [{ name: "Яйця", qty: 0, unit: "шт" }])
        .status,
    ).toBe("missing");
  });

  it("різні форми назви не подвоюють запас", () => {
    const milk = [{ name: "Молоко", qty: 200, unit: "мл" }];
    for (const second of ["Молока 150 мл", "Молоко 150 мл"])
      expect(recipeAvailability(["Молоко 200 мл", second], milk)).toMatchObject(
        { status: "missing", missing: [{ quantity: "150 мл" }] },
      );
    expect(
      recipeAvailability(
        ["Сир кисломолочний 150 г", "Сир кисломолочний 5% 150 г"],
        [{ ...curd, qty: 200 }],
      ).status,
    ).toBe("missing");
  });

  it("сіль, вода, перець, олія: лише точна назва без кількості", () => {
    const eggs = [{ name: "Яйця", qty: 2, unit: "шт" }];
    const status = (extra: string) =>
      recipeAvailability(["Яйця 2 шт", extra], eggs).status;
    for (const extra of ["Сіль", "Вода", "Олія", "Перець за смаком"])
      expect(status(extra)).toBe("ready");
    for (const extra of [
      "Перець болгарський",
      "Олія кунжутна",
      "Вода мінеральна",
      "Олія 200 мл",
    ])
      expect(status(extra)).toBe("missing");
    expect(status("Олія 2 ст. л.")).toBe("check");
  });

  it("рядок, який не розібрати без втрат, дає «звір»", () => {
    const pantry = [{ name: "Молоко", qty: 1, unit: "л" }];
    expect(recipeAvailability(["Молоко, мед"], pantry).status).toBe("check");
    expect(recipeAvailability([], pantry).status).toBe("check");
  });

  it("діапазон рахуємо за більшим числом", () => {
    const need = ["Молоко 150–250 мл"];
    const milk = (qty: number) => [{ name: "Молоко", qty, unit: "мл" }];
    expect(recipeAvailability(need, milk(200)).status).toBe("missing");
    expect(recipeAvailability(need, milk(250)).status).toBe("ready");
  });
});
