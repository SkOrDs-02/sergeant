import { describe, expect, it } from "vitest";
import { categorizeFood } from "./foodCategories.js";
import {
  UNQUANTIFIED_CALC_NOTE,
  matchPantryItemName,
  applyPantryToShoppingList,
  mergeLowStockIntoList,
  parseQuantity,
  LOW_STOCK_CALC_NOTE,
  LOW_STOCK_CATEGORY_NAME,
  type CalculatedShoppingList,
} from "./shoppingListPantryMath.js";
import type { ShoppingList } from "./shoppingList.js";

function item(
  id: string,
  name: string,
  quantity: string,
  overrides: Partial<{ note: string; checked: boolean }> = {},
) {
  return {
    id,
    name,
    quantity,
    note: overrides.note ?? "",
    checked: overrides.checked ?? false,
  };
}

function listOf(categories: ShoppingList["categories"]): ShoppingList {
  return { categories };
}

// Мінімальна заглушка `categorizeFood` для `mergeLowStockIntoList` — не
// тягне залежність на `foodCategories.ts` у більшості тестів, де категорія
// не важлива.
const noopCategorize = () => ({ id: "other" });

describe("parseQuantity", () => {
  it("parses grams", () => {
    expect(parseQuantity("700 г")).toEqual({ value: 700, unit: "г" });
  });

  it("parses fractional kilograms with a dot", () => {
    expect(parseQuantity("1.2 кг")).toEqual({ value: 1.2, unit: "кг" });
  });

  it("parses fractional kilograms with a comma", () => {
    expect(parseQuantity("1,2 кг")).toEqual({ value: 1.2, unit: "кг" });
  });

  it("parses count", () => {
    expect(parseQuantity("2 шт")).toEqual({ value: 2, unit: "шт" });
  });

  it("parses millilitres and litres", () => {
    expect(parseQuantity("500 мл")).toEqual({ value: 500, unit: "мл" });
    expect(parseQuantity("2 л")).toEqual({ value: 2, unit: "л" });
  });

  it("parses without a space between number and unit", () => {
    expect(parseQuantity("700г")).toEqual({ value: 700, unit: "г" });
  });

  it("returns null for a bare number without a unit", () => {
    expect(parseQuantity("3")).toBeNull();
  });

  it("returns null for an unrecognized unit", () => {
    expect(parseQuantity("2 пучки")).toBeNull();
  });

  it("returns null for empty/garbage input", () => {
    expect(parseQuantity("")).toBeNull();
    expect(parseQuantity("щіпка")).toBeNull();
    expect(parseQuantity(undefined)).toBeNull();
  });

  it("returns null for zero or negative quantities", () => {
    expect(parseQuantity("0 г")).toBeNull();
    expect(parseQuantity("-5 г")).toBeNull();
  });
});

describe("applyPantryToShoppingList", () => {
  it("does not match a unit-only or qualifier-only name against food in the pantry", () => {
    const list = listOf([
      {
        name: "Різне",
        items: [item("u", "500 грам", ""), item("q", "Домашнє", "500 г")],
      },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "Домашній сир", qty: 1000, unit: "г" },
      { name: "500 г цукру", qty: 1000, unit: "г" },
    ]);

    expect(result.categories[0]?.items).toMatchObject([
      { id: "u", name: "500 грам", quantity: "", calcNote: "" },
      { id: "q", name: "Домашнє", quantity: "500 г", calcNote: "" },
    ]);
    expect(result.athome).toEqual([]);
  });

  it("(б) leaves a partial-coverage item with reduced quantity and a calcNote — same unit", () => {
    const list = listOf([
      { name: "Молочні продукти", items: [item("i1", "Молоко", "700 г")] },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "молоко", qty: 400, unit: "г" },
    ]);
    expect(result.athome).toHaveLength(0);
    expect(result.categories).toHaveLength(1);
    const out = result.categories[0]!.items[0]!;
    expect(out.quantity).toBe("300 г");
    expect(out.calcNote).toBe("700 г − 400 г у коморі");
    expect(out.calcSource).toBe("list");
  });

  it("(б) converts кг↔г when subtracting", () => {
    const list = listOf([
      { name: "Крупи", items: [item("i1", "Картопля", "1.2 кг")] },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "картопля", qty: 400, unit: "г" },
    ]);
    const out = result.categories[0]!.items[0]!;
    expect(out.quantity).toBe("0.8 кг");
    expect(out.calcNote).toBe("1.2 кг − 0.4 кг у коморі");
  });

  it("(б) converts л↔мл when subtracting", () => {
    const list = listOf([
      { name: "Напої", items: [item("i1", "Олія", "2 л")] },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "олія", qty: 500, unit: "мл" },
    ]);
    const out = result.categories[0]!.items[0]!;
    expect(out.quantity).toBe("1.5 л");
    expect(out.calcNote).toBe("2 л − 0.5 л у коморі");
  });

  it("(а) moves a fully-covered item to `athome` and keeps the original quantity", () => {
    const list = listOf([
      { name: "Молочні продукти", items: [item("i1", "Молоко", "700 г")] },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "молоко", qty: 900, unit: "г" },
    ]);
    expect(result.categories).toHaveLength(0);
    expect(result.athome).toHaveLength(1);
    const out = result.athome[0]!;
    expect(out.quantity).toBe("700 г");
    expect(out.categoryName).toBe("Молочні продукти");
  });

  it("(а) boundary — pantry has exactly the needed amount (inclusive)", () => {
    const list = listOf([
      { name: "Молочні продукти", items: [item("i1", "Молоко", "700 г")] },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "молоко", qty: 700, unit: "г" },
    ]);
    expect(result.categories).toHaveLength(0);
    expect(result.athome).toHaveLength(1);
  });

  it("(в) incomparable units — count in pantry vs mass in list, quantity unchanged with a review calcNote", () => {
    const list = listOf([
      { name: "Яйця", items: [item("i1", "Яйце", "500 г")] },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "яйце", qty: 6, unit: "шт" },
    ]);
    const out = result.categories[0]!.items[0]!;
    expect(out.quantity).toBe("500 г");
    expect(out.calcNote).toBe("в коморі є 6 шт — звір сам");
  });

  it("(в) unparseable list quantity — продукт удома є: «Вже вдома» з приміткою звірити", () => {
    const list = listOf([
      { name: "Приправи", items: [item("i1", "Сіль", "щіпка")] },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "сіль", qty: 200, unit: "г" },
    ]);
    expect(result.categories).toHaveLength(0);
    const out = result.athome[0]!;
    expect(out.quantity).toBe("щіпка");
    expect(out.calcNote).toBe("в коморі є 200 г — звір сам");
  });

  it("MAJOR-B: комора БЕЗ кількостей покриває потребу: «Вже вдома» з приміткою звірити", () => {
    const list = listOf([
      {
        name: "Продукти",
        items: [
          item("g", "Гречка", "500 г"),
          item("r", "Рис", "300 г"),
          item("m", "Молоко", "1 л"),
          item("e", "Яйця", "10 шт"),
          item("s", "Сіль", "за смаком"),
          item("x", "Помідори", "1 кг"),
        ],
      },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "гречка", qty: null, unit: null },
      { name: "молоко", qty: null, unit: null },
      { name: "яйця", qty: undefined, unit: undefined },
      { name: "рис", qty: 1, unit: "кг" },
      { name: "сіль", qty: null, unit: null },
    ]);
    expect(result.athome.map((i) => i.name)).toEqual([
      "Гречка",
      "Рис",
      "Молоко",
      "Яйця",
      "Сіль",
    ]);
    expect(result.athome.find((i) => i.name === "Гречка")!.calcNote).toBe(
      UNQUANTIFIED_CALC_NOTE,
    );
    expect(result.athome.find((i) => i.name === "Сіль")!.calcNote).toBe(
      UNQUANTIFIED_CALC_NOTE,
    );
    expect(result.categories[0]!.items.map((i) => i.name)).toEqual([
      "Помідори",
    ]);
  });

  it("MAJOR-B: позиція комори з qty ≤ 0 (прибрана) не покриває потребу", () => {
    const result = applyPantryToShoppingList(
      listOf([{ name: "К", items: [item("g", "Гречка", "500 г")] }]),
      [{ name: "гречка", qty: 0, unit: "г" }],
    );
    expect(result.athome).toHaveLength(0);
    expect(result.categories[0]!.items).toHaveLength(1);
  });

  it("(г) no pantry match — item passes through unchanged, no calcNote", () => {
    const list = listOf([
      { name: "Овочі", items: [item("i1", "Огірок", "4 шт")] },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "молоко", qty: 900, unit: "г" },
    ]);
    const out = result.categories[0]!.items[0]!;
    expect(out.quantity).toBe("4 шт");
    expect(out.calcNote).toBe("");
    expect(result.athome).toHaveLength(0);
  });

  it("sums duplicate pantry entries with the same canonical key before comparing", () => {
    const list = listOf([
      { name: "Приправи", items: [item("i1", "Цукор", "1 кг")] },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "цукру", qty: 400, unit: "г" },
      { name: "цукор", qty: 300, unit: "г" },
    ]);
    const out = result.categories[0]!.items[0]!;
    // 400 + 300 = 700 г < 1 кг → ще 0.3 кг бракує (одиниця лишається одиницею позиції).
    expect(out.quantity).toBe("0.3 кг");
    expect(out.calcNote).toBe("1 кг − 0.7 кг у коморі");
  });

  it("matches names through alias normalization (огірки → огірок)", () => {
    const list = listOf([
      { name: "Овочі", items: [item("i1", "огірки", "4 шт")] },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "Огірок", qty: 10, unit: "шт" },
    ]);
    expect(result.categories).toHaveLength(0);
    expect(result.athome).toHaveLength(1);
  });

  it("drops a category entirely once every item in it moves to `athome`", () => {
    const list = listOf([
      {
        name: "Молочні продукти",
        items: [item("i1", "Молоко", "700 г"), item("i2", "Сир", "200 г")],
      },
    ]);
    const result = applyPantryToShoppingList(list, [
      { name: "молоко", qty: 900, unit: "г" },
      { name: "сир", qty: 500, unit: "г" },
    ]);
    expect(result.categories).toHaveLength(0);
    expect(result.athome).toHaveLength(2);
  });
});

describe("mergeLowStockIntoList", () => {
  function calc(): CalculatedShoppingList {
    return {
      categories: [
        {
          name: "Овочі",
          items: [] as CalculatedShoppingList["categories"][number]["items"],
        },
      ],
      athome: [],
    };
  }

  it("(г) appends a low-stock pantry item not already in the list", () => {
    const base = calc();
    const result = mergeLowStockIntoList(
      base,
      [{ name: "сіль", qty: 50, unit: "г" }],
      noopCategorize,
    );
    const added = result.categories
      .flatMap((c) => c.items)
      .find((i) => i.name === "сіль");
    expect(added).toBeDefined();
    expect(added?.calcNote).toBe(LOW_STOCK_CALC_NOTE);
    expect(added?.calcSource).toBe("pantry-low-stock");
    expect(added?.checked).toBe(false);
  });

  it("falls back to the dedicated category when nothing related exists in the list", () => {
    const base = calc();
    const result = mergeLowStockIntoList(
      base,
      [{ name: "сіль", qty: 50, unit: "г" }],
      noopCategorize,
    );
    const fallbackCat = result.categories.find(
      (c) => c.name === LOW_STOCK_CATEGORY_NAME,
    );
    expect(fallbackCat?.items.map((i) => i.name)).toEqual(["сіль"]);
  });

  it("reuses an existing related category when `categorize` matches it", () => {
    const base: CalculatedShoppingList = {
      categories: [
        {
          name: "Молочні продукти",
          items: [
            {
              id: "i1",
              name: "Молоко",
              quantity: "700 г",
              note: "",
              checked: false,
              calcNote: "",
              calcSource: "list",
            },
          ],
        },
      ],
      athome: [],
    };
    const dairyCategorize = (name: unknown) => {
      const n = String(name).toLowerCase();
      return {
        id: n.includes("молок") || n.includes("сир") ? "dairy" : "other",
      };
    };
    const result = mergeLowStockIntoList(
      base,
      [{ name: "сир", qty: 30, unit: "г" }],
      dairyCategorize,
    );
    const dairyCat = result.categories.find(
      (c) => c.name === "Молочні продукти",
    );
    expect(dairyCat?.items.map((i) => i.name)).toContain("сир");
    expect(
      result.categories.some((c) => c.name === LOW_STOCK_CATEGORY_NAME),
    ).toBe(false);
  });

  it("reuses a category represented only by an at-home item when replenishing stock", () => {
    const list = listOf([
      { name: "Фрукти на сніданок", items: [item("apple", "Яблуко", "250 г")] },
      { name: "Молочне для меню", items: [item("yogurt", "Йогурт", "500 г")] },
    ]);
    const pantry = [
      { name: "Яблуко", qty: 500, unit: "г" },
      { name: "Йогурт", qty: 0.6, unit: "кг" },
      { name: "Молоко", qty: 0.15, unit: "л" },
    ];
    const base = applyPantryToShoppingList(list, pantry);

    expect(base.categories).toEqual([]);
    expect(base.athome).toMatchObject([
      { name: "Яблуко", quantity: "250 г", categoryName: "Фрукти на сніданок" },
      { name: "Йогурт", quantity: "500 г", categoryName: "Молочне для меню" },
    ]);
    const atHomeBeforeReplenishment = structuredClone(base.athome);

    const result = mergeLowStockIntoList(base, pantry, categorizeFood);

    expect(result.categories).toMatchObject([
      {
        name: "Молочне для меню",
        items: [
          {
            name: "Молоко",
            quantity: "",
            checked: false,
            calcNote: LOW_STOCK_CALC_NOTE,
            calcSource: "pantry-low-stock",
          },
        ],
      },
    ]);
    expect(result.athome).toEqual(atHomeBeforeReplenishment);
  });

  it("does not duplicate a pantry item already present in the calculated list", () => {
    const base: CalculatedShoppingList = {
      categories: [
        {
          name: "Приправи",
          items: [
            {
              id: "i1",
              name: "Сіль",
              quantity: "щіпка",
              note: "",
              checked: false,
              calcNote: "",
              calcSource: "list",
            },
          ],
        },
      ],
      athome: [],
    };
    const result = mergeLowStockIntoList(
      base,
      [{ name: "сіль", qty: 50, unit: "г" }],
      noopCategorize,
    );
    const allNames = result.categories.flatMap((c) =>
      c.items.map((i) => i.name),
    );
    expect(allNames.filter((n) => n.toLowerCase() === "сіль")).toHaveLength(1);
  });

  it("does not duplicate a pantry item already sitting in `athome`", () => {
    const base: CalculatedShoppingList = {
      categories: [],
      athome: [
        {
          id: "i1",
          name: "Молоко",
          quantity: "700 г",
          note: "",
          checked: false,
          calcNote: "",
          calcSource: "list",
          categoryName: "Молочні продукти",
        },
      ],
    };
    const result = mergeLowStockIntoList(
      base,
      [{ name: "молоко", qty: 50, unit: "г" }],
      noopCategorize,
    );
    expect(result.categories).toHaveLength(0);
  });

  it("does not add a pantry item that is not low-stock", () => {
    const base = calc();
    const result = mergeLowStockIntoList(
      base,
      [{ name: "сіль", qty: 900, unit: "г" }],
      noopCategorize,
    );
    expect(result.categories.flatMap((c) => c.items)).toHaveLength(0);
  });

  it("sums duplicate pantry entries before evaluating the low-stock threshold", () => {
    const base = calc();
    // Дві позиції по 60 г кожна — разом 120 г, вище порога 100 г → НЕ low-stock.
    const result = mergeLowStockIntoList(
      base,
      [
        { name: "консерва тунця", qty: 60, unit: "г" },
        { name: "консерва тунця", qty: 60, unit: "г" },
      ],
      noopCategorize,
    );
    expect(result.categories.flatMap((c) => c.items)).toHaveLength(0);
  });

  it("returns the input unchanged when there is nothing low-stock to merge", () => {
    const base = calc();
    const result = mergeLowStockIntoList(base, [], noopCategorize);
    expect(result).toBe(base);
  });

  it("ignores pantry items with unrecognized units for the low-stock check", () => {
    const base = calc();
    const result = mergeLowStockIntoList(
      base,
      [{ name: "паста", qty: 1, unit: "уп" }],
      noopCategorize,
    );
    expect(result.categories.flatMap((c) => c.items)).toHaveLength(0);
  });
});

describe("applyPantryToShoppingList: округлення і спільний запас", () => {
  const list = (
    items: Array<{ cat: string; name: string; quantity: string }>,
  ) => ({
    categories: [...new Set(items.map((i) => i.cat))].map((name) => ({
      name,
      items: items
        .filter((i) => i.cat === name)
        .map((i, n) => ({
          id: `${name}${n}`,
          name: i.name,
          quantity: i.quantity,
          note: "",
          checked: false,
        })),
    })),
  });

  it("залишок, що округлюється в нуль, означає «покрито коморою»", () => {
    const eggs = applyPantryToShoppingList(
      list([{ cat: "A", name: "Яйця", quantity: "10 шт" }]),
      [{ name: "Яйця", qty: 9.7, unit: "шт" }],
    );
    expect(eggs.categories).toHaveLength(0);
    expect(eggs.athome).toHaveLength(1);
    const kg = applyPantryToShoppingList(
      list([{ cat: "A", name: "Борошно", quantity: "1 кг" }]),
      [{ name: "Борошно", qty: 0.996, unit: "кг" }],
    );
    expect(kg.athome).toHaveLength(1);
  });

  it("два рядки з одним ключем діляться одним запасом", () => {
    const r = applyPantryToShoppingList(
      list([
        { cat: "A", name: "Яйця", quantity: "10 шт" },
        { cat: "B", name: "яйця", quantity: "8 шт" },
      ]),
      [{ name: "Яйця", qty: 12, unit: "шт" }],
    );
    expect(r.athome).toHaveLength(1);
    expect(r.categories).toHaveLength(1);
    expect(r.categories[0]!.items[0]!.quantity).toBe("6 шт");
  });

  it("mergeLowStockIntoList дає стабільні id", () => {
    const empty = { categories: [], athome: [] };
    const pantry = [{ name: "Сіль", qty: 10, unit: "г" }];
    const a = mergeLowStockIntoList(empty, pantry, () => ({ id: "x" }));
    const b = mergeLowStockIntoList(empty, pantry, () => ({ id: "x" }));
    expect(a.categories[0]!.items[0]!.id).toBe(b.categories[0]!.items[0]!.id);
  });
});

describe("applyPantryToShoppingList: межа округлення і нотатка з пулу", () => {
  const mk = (items: Array<[string, string, string]>) => ({
    categories: items.map(([cat, name, quantity], n) => ({
      name: cat,
      items: [{ id: `i${n}`, name, quantity, note: "", checked: false }],
    })),
  });

  it("залишає в покупках рядок без точної кількості, якщо весь відомий запас уже враховано", () => {
    const r = applyPantryToShoppingList(
      mk([
        ["Сніданок", "яйця", "12 шт"],
        ["Вечеря", "яйця", "декілька"],
      ]),
      [{ name: "Яйця", qty: 12, unit: "шт" }],
    );
    expect(r.athome.map((entry) => entry.id)).toEqual(["i0"]);
    expect(r.categories).toMatchObject([
      {
        name: "Вечеря",
        items: [{ id: "i1", quantity: "декілька", calcNote: "" }],
      },
    ]);
  });

  it("пропонує звірити другий рядок, якщо лишається позиція без заміру запасу", () => {
    const r = applyPantryToShoppingList(
      mk([
        ["A", "яйця", "12 шт"],
        ["B", "яйця", "декілька"],
      ]),
      [
        { name: "Яйця", qty: 12, unit: "шт" },
        { name: "яйця", qty: null, unit: null },
      ],
    );
    expect(r.athome).toMatchObject([
      { id: "i0" },
      { id: "i1", calcNote: UNQUANTIFIED_CALC_NOTE },
    ]);
  });

  it("1 кг проти 995 г покрито (залишок рівно півкроку показу)", () => {
    const r = applyPantryToShoppingList(mk([["A", "Борошно", "1 кг"]]), [
      { name: "Борошно", qty: 995, unit: "г" },
    ]);
    expect(r.athome).toHaveLength(1);
    expect(r.categories).toHaveLength(0);
  });

  it("1 кг проти 900 г лишає «0.1 кг»", () => {
    const r = applyPantryToShoppingList(mk([["A", "Борошно", "1 кг"]]), [
      { name: "Борошно", qty: 900, unit: "г" },
    ]);
    expect(r.categories[0]!.items[0]!.quantity).toBe("0.1 кг");
  });

  it("нотатка «звір сам» показує залишок пулу, а не повний запас", () => {
    const r = applyPantryToShoppingList(
      mk([
        ["A", "Яйця", "10 шт"],
        ["B", "яйця", "декілька"],
      ]),
      [{ name: "Яйця", qty: 12, unit: "шт" }],
    );
    const second = r.athome.find((i) => i.categoryName === "B")!;
    expect(second.calcNote).toBe("в коморі є 2 шт — звір сам");
  });
});

describe("L2: запасне нечітке зіставлення назв", () => {
  const one = (name: string, quantity: string) =>
    listOf([{ name: "К", items: [item("i1", name, quantity)] }]);

  it("«Куряче філе 2760 г» віднімає «курка філе 1,2 кг»", () => {
    const r = applyPantryToShoppingList(one("Куряче філе", "2760 г"), [
      { name: "курка філе", qty: 1.2, unit: "кг" },
    ]);
    expect(r.categories[0]!.items[0]!.quantity).toBe("1560 г");
    expect(r.categories[0]!.items[0]!.calcNote).toContain("у коморі");
  });

  it("R2: нечіткий збіг показує, з чим зіставлено («вдома: …»); жирний ≠ знежирений", () => {
    const r = applyPantryToShoppingList(one("Куряче філе", "2760 г"), [
      { name: "курка філе", qty: 1.2, unit: "кг" },
    ]);
    expect(r.categories[0]!.items[0]!.calcNote).toContain("вдома: курка філе");
    const fat = applyPantryToShoppingList(one("Сир жирний", "500 г"), [
      { name: "сир знежирений", qty: 500, unit: "г" },
    ]);
    expect(fat.athome).toHaveLength(0);
    expect(fat.categories[0]!.items[0]!.quantity).toBe("500 г");
    expect(fat.categories[0]!.items[0]!.calcNote).toContain("схоже, вдома є");
  });

  it("«Сир 9% 2850 г» віднімає «сир 500 г»", () => {
    const r = applyPantryToShoppingList(one("Сир 9%", "2850 г"), [
      { name: "сир", qty: 500, unit: "г" },
    ]);
    expect(r.categories[0]!.items[0]!.quantity).toBe("2350 г");
  });

  it.each([
    ["Сир", "сирок глазурований", "г"],
    ["Молоко", "молоко згущене", "г"],
    ["Масло", "масло оливкове", "г"],
  ])("хибна пара «%s» ↔ «%s»: не віднімаємо, лише примітка", (need, have) => {
    const r = applyPantryToShoppingList(one(need, "500 г"), [
      { name: have, qty: 500, unit: "г" },
    ]);
    const out = r.categories[0]?.items[0];
    expect(r.athome).toHaveLength(0);
    if (need === "Сир") {
      // «сир» і «сирок» — різні корені: зіставлення немає взагалі.
      expect(out!.quantity).toBe("500 г");
      expect(out!.calcNote).toBe("");
    } else {
      expect(out!.quantity).toBe("500 г");
      expect(out!.calcNote).toContain("схоже, вдома є");
      expect(out!.calcNote).toContain("звір сам");
    }
  });

  it("кілька кандидатів: не віднімаємо, примітка зі списком", () => {
    const r = applyPantryToShoppingList(one("Куряче філе", "1000 г"), [
      { name: "курка філе", qty: 1, unit: "кг" },
      { name: "курка грудка", qty: 1, unit: "кг" },
    ]);
    const out = r.categories[0]!.items[0]!;
    expect(out.quantity).toBe("1000 г");
    expect(out.calcNote).toContain("схоже, вдома є");
    expect(out.calcNote).toContain("курка філе");
    expect(out.calcNote).toContain("курка грудка");
  });

  it("matchPantryItemName: «Сир 9%» → наявний «сир»; хибна пара → null", () => {
    expect(
      matchPantryItemName("Сир 9%", [{ name: "сир", qty: 500, unit: "г" }]),
    ).toBe("сир");
    expect(
      matchPantryItemName("Сир", [
        { name: "сирок глазурований", qty: 1, unit: "шт" },
      ]),
    ).toBeNull();
    expect(
      matchPantryItemName("Молоко", [
        { name: "молоко згущене", qty: 1, unit: "шт" },
      ]),
    ).toBeNull();
  });
});

describe("D-A: ручна позиція — явний намір купити; згенерована — потреба мінус комора", () => {
  const manual = (name: string) =>
    listOf([
      {
        name: "К",
        items: [{ ...item("m", name, ""), source: "manual" as const }],
      },
    ]);
  const generated = (name: string, quantity: string) =>
    listOf([
      {
        name: "К",
        items: [{ ...item("a", name, quantity), source: "ai" as const }],
      },
    ]);

  it("ручна «яйця 30 шт» при «яйця 10 шт»: активна, 30 шт, нейтральна примітка", () => {
    const r = applyPantryToShoppingList(manual("яйця 30 шт"), [
      { name: "яйця", qty: 10, unit: "шт" },
    ]);
    expect(r.athome).toHaveLength(0);
    const out = r.categories[0]!.items[0]!;
    expect(out.name).toBe("яйця 30 шт");
    expect(out.quantity).toBe("");
    expect(out.calcNote).toBe("вдома є: яйця 10 шт");
  });

  it("ручна «Куряче філе 2 кг» при «курка філе 1,2 кг»: активна, примітка з назвою комори", () => {
    const r = applyPantryToShoppingList(manual("Куряче філе 2 кг"), [
      { name: "курка філе", qty: 1.2, unit: "кг" },
    ]);
    expect(r.athome).toHaveLength(0);
    expect(r.categories[0]!.items[0]!.calcNote).toContain("курка філе");
  });

  it("ручна «молоко 1 л» при «молоко 1 л» удома: намір купити не губиться", () => {
    const r = applyPantryToShoppingList(manual("молоко 1 л"), [
      { name: "молоко", qty: 1, unit: "л" },
    ]);
    expect(r.athome).toHaveLength(0);
    expect(r.categories[0]!.items).toHaveLength(1);
  });

  it("згенерована «яйця» з quantity «30 шт» при 10 шт → 20 шт", () => {
    const r = applyPantryToShoppingList(generated("Яйця", "30 шт"), [
      { name: "яйця", qty: 10, unit: "шт" },
    ]);
    expect(r.categories[0]!.items[0]!.quantity).toBe("20 шт");
  });

  it("згенерована з кількістю лише в назві («яйця 30 шт», quantity порожнє) → теж 20 шт", () => {
    const r = applyPantryToShoppingList(generated("яйця 30 шт", ""), [
      { name: "яйця", qty: 10, unit: "шт" },
    ]);
    const out = r.categories[0]!.items[0]!;
    expect(out.quantity).toBe("20 шт");
    expect(out.name.toLowerCase()).toBe("яйця");
  });

  it("згенерована «сіль за смаком» при «сіль» без кількості → «Вже вдома» з чесною приміткою", () => {
    const r = applyPantryToShoppingList(generated("Сіль", "за смаком"), [
      { name: "сіль", qty: null, unit: null },
    ]);
    expect(r.categories).toHaveLength(0);
    expect(r.athome[0]!.calcNote).toBe(UNQUANTIFIED_CALC_NOTE);
  });

  it("згенерована, повністю покрита коморою, іде у «Вже вдома»", () => {
    const r = applyPantryToShoppingList(generated("Яйця", "10 шт"), [
      { name: "яйця", qty: 12, unit: "шт" },
    ]);
    expect(r.athome).toHaveLength(1);
  });

  it.each([0, 400])(
    "не виводить одиницю з голого числа (запас %i шт)",
    (qty) => {
      const result = applyPantryToShoppingList(generated("Нутелла 350", ""), [
        { name: "Нутелла", qty, unit: "шт" },
      ]);
      expect(result.athome).toEqual([]);
      expect(result.categories.flatMap(({ items }) => items)).toEqual([
        expect.objectContaining({ name: "Нутелла 350", quantity: "" }),
      ]);
    },
  );
});
