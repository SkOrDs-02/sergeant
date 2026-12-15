/**
 * Стрес-тести парсерів і злиття списку покупок: жоден рядок не кидає, час
 * лінійний на патологічному вводі (ReDoS), кількість ніколи не NaN, id
 * детерміновані й без колізій. Сідований PRNG замість `fast-check`.
 */
import { describe, expect, it } from "vitest";

import {
  buildPantryIndex,
  findPantryMatch,
  genericFoodName,
  normalizeReceiptItemName,
} from "./receiptItemName.js";
import { resolvePantryItemIds } from "./pantryItemId.js";
import {
  canonicalFoodKey,
  displayFoodName,
  matchFoodName,
  normalizeUnit,
  parseLoosePantryText,
} from "./pantryTextParser.js";
import { shortHash, stableRecipeId } from "./recipeIds.js";
import {
  findShoppingCategory,
  resolveShoppingCategory,
} from "./shoppingCategories.js";
import { normalizeShoppingList, type ShoppingList } from "./shoppingList.js";
import { parseQuantity } from "./shoppingListPantryMath.js";
import { toBase } from "./units.js";
import { forAll, pick, type Rng } from "./stressKit.testkit.js";

const CODES = [
  0x0, 0x7, 0x1b, 0x200f, 0x202e, 0x202b, 0xfeff, 0xd800, 0xdfff, 0x1f600, 0xe9,
];
const FRAGMENTS = [
  ...CODES.map((c) => String.fromCodePoint(c)),
  " ",
  "  ",
  "\t",
  "\n",
  "\u00a0",
  "\u202f",
  ",",
  ";",
  ":",
  "：",
  ".",
  "-",
  "–",
  "—",
  "/",
  "x",
  "×",
  "%",
  "e",
  "E",
  "+",
  "1",
  "2,5",
  "0",
  "1e9",
  "1/2",
  "1 1/2",
  "5-6",
  "1 000",
  "2x500г",
  "-5",
  "г",
  "кг",
  "мл",
  "л",
  "шт",
  "уп",
  "десяток",
  "Молоко",
  "яйця",
  "Мʼясо",
  "М'ясо",
  "2,2%",
  "(",
  ")",
  "'",
  "’",
  "ʼ",
];

function junk(r: Rng): string {
  const n = Math.floor(r() * 14);
  let s = "";
  for (let i = 0; i < n; i += 1) s += pick(r, FRAGMENTS);
  return s;
}

describe("парсери: довільний рядок не кидає і не віддає NaN", () => {
  it("parseLoosePantryText / нормалізація назв / одиниці / категорії", () => {
    forAll("не кидає", 101, junk, (s) => {
      const items = parseLoosePantryText(s);
      for (const it of items) {
        expect(it.name.length).toBeGreaterThan(0);
        if (it.qty != null) {
          expect(Number.isFinite(it.qty) && it.qty > 0 && it.qty <= 1e7).toBe(
            true,
          );
          expect(it.unit).not.toBeNull();
        } else {
          expect(it.unit).toBeNull();
        }
      }
      for (const fn of [
        normalizeReceiptItemName,
        genericFoodName,
        canonicalFoodKey,
        matchFoodName,
        displayFoodName,
        normalizeUnit,
        findShoppingCategory,
        (x: string) => resolveShoppingCategory(x, x),
        (x: string) =>
          stableRecipeId({ title: x, ingredients: [x], steps: [x] }),
      ]) {
        expect(() => fn(s)).not.toThrow();
      }
      const q = parseQuantity(s);
      expect(q === null || (Number.isFinite(q.value) && q.value > 0)).toBe(
        true,
      );
      const shopped = normalizeShoppingList({
        categories: [{ name: s, items: [{ name: s, quantity: s }] }],
      });
      expect(Array.isArray(shopped.categories)).toBe(true);
    });
  });
});

describe("parse(format(x)) стабільний", () => {
  it("«кількість одиниця назва» і «назва кількість одиниця» повертають ті самі поля", () => {
    forAll(
      "round-trip парсера",
      102,
      (r) => ({
        name: pick(r, [
          "Огірок",
          "Сир Яготинський",
          "борошно",
          "Гречана крупа",
          "Кава Lavazza",
        ]),
        qty: Math.round(10 ** (r() * 8 - 3) * 1000) / 1000 || 0.001,
        unit: pick(r, ["г", "кг", "мл", "л", "шт"]),
        comma: r() < 0.5,
        leading: r() < 0.5,
      }),
      ({ name, qty, unit, comma, leading }) => {
        const num = comma ? String(qty).replace(".", ",") : String(qty);
        const text = leading
          ? `${num} ${unit} ${name}`
          : `${name} ${num} ${unit}`;
        const got = parseLoosePantryText(text);
        expect(got).toHaveLength(1);
        expect(got[0]).toMatchObject({ name, qty, unit });
      },
    );
  });
});

describe("лінійний час на патологічному вводі", () => {
  // Стеля щедра для повільного CI: квадратична поведінка на 50-100 тис.
  // символів дала б десятки секунд, а лінійна вкладається в сотні мс.
  const CEILING_MS = 2500;
  const N = 50_000;
  const PATHOLOGICAL: Record<string, string> = {
    пробіли: `a${" ".repeat(N)}x`,
    "одиниці через пробіл": `${"1 ".repeat(N)}г`,
    цифри: `${"1".repeat(N)}!`,
    "число-слово": `${"1 а ".repeat(N / 2)}!`,
    коми: ",".repeat(N),
    "цифри з комою": "1,".repeat(N),
    дроби: `${"1/".repeat(N)}x`,
    "змішані дроби": `${"1 1/".repeat(N / 2)}2 кг`,
    діапазони: `${"5-".repeat(N)}6 г`,
    тисячні: `${"1 000 ".repeat(N / 6)}г`,
    добутки: `${"2x".repeat(N)}1`,
    крапки: `я${".".repeat(N)}`,
    двокрапки: `${"а:".repeat(N)}1 г`,
    відсотки: `${"%".repeat(N)}`,
    апострофи: `${"м'".repeat(N)}`,
    літери: "ц".repeat(N * 2),
    токени: `${"Молоко ".repeat(N / 7)}900 г`,
  };

  for (const [name, input] of Object.entries(PATHOLOGICAL)) {
    it(`${name}: усі парсери вкладаються в ${CEILING_MS} мс`, () => {
      const fns: Array<[string, (s: string) => unknown]> = [
        ["parseLoosePantryText", parseLoosePantryText],
        ["normalizeReceiptItemName", normalizeReceiptItemName],
        ["genericFoodName", genericFoodName],
        ["canonicalFoodKey", canonicalFoodKey],
        ["parseQuantity", parseQuantity],
        ["findShoppingCategory", findShoppingCategory],
        [
          "stableRecipeId",
          (s) => stableRecipeId({ title: s, ingredients: [s], steps: [s] }),
        ],
      ];
      for (const [fnName, fn] of fns) {
        const t0 = performance.now();
        fn(input);
        const ms = performance.now() - t0;
        expect(
          ms,
          `${fnName} на «${name}» (${input.length} симв.)`,
        ).toBeLessThan(CEILING_MS);
      }
    });
  }
});

describe("id: детерміновані й без колізій", () => {
  it("stableRecipeId: той самий рецепт дає той самий id, перестановка кроків понад десять не міняє", () => {
    forAll(
      "stableRecipeId",
      111,
      (r) => ({
        title: junk(r),
        ingredients: Array.from({ length: Math.floor(r() * 5) }, () => junk(r)),
        steps: Array.from({ length: Math.floor(r() * 14) }, () => junk(r)),
        timeMinutes: r() < 0.5 ? 20 : null,
        servings: 2,
      }),
      (recipe) => {
        const a = stableRecipeId(recipe);
        expect(stableRecipeId(structuredClone(recipe))).toBe(a);
        expect(a).toMatch(/^rcp_ai_[0-9a-z]+$/);
        // Кроки понад 10 непорожніх у хеш не входять: без цього хвіст ламав би кеш.
        if (recipe.steps.filter((x) => x.trim()).length >= 10) {
          expect(
            stableRecipeId({ ...recipe, steps: [...recipe.steps, "хвіст"] }),
          ).toBe(a);
        }
      },
      200,
    );
  });

  it("5000 різних рецептів: без колізій id", () => {
    const seen = new Map<string, number>();
    for (let i = 0; i < 5000; i += 1) {
      const id = stableRecipeId({
        title: `Рецепт ${i}`,
        ingredients: [`інгредієнт ${i % 17}`, `${i}`],
        steps: [`крок ${i}`],
        servings: 1 + (i % 4),
      });
      expect(seen.has(id), `колізія ${i} з ${seen.get(id)}: ${id}`).toBe(false);
      seen.set(id, i);
    }
    expect(shortHash("")).toBe(shortHash(""));
  });

  it("resolvePantryItemIds: унікальні, детерміновані, явні id зберігаються", () => {
    forAll(
      "id позицій",
      112,
      (r) => ({
        items: Array.from({ length: Math.floor(r() * 30) }, () => ({
          id: pick(r, [null, "", "  ", "pi_a", "pi_b", "home::0::x", " pi_a "]),
          name: pick(r, ["x", "x", "y", null]),
        })),
        taken: pick(r, [[], ["pi_c"], ["home::1::x"]]),
      }),
      ({ items, taken }) => {
        const run = () => resolvePantryItemIds("home", items, new Set(taken));
        const ids = run();
        expect(ids).toEqual(run());
        expect(ids).toHaveLength(items.length);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids)
          expect(
            taken.includes(id) && !items.some((x) => x.id?.trim() === id),
          ).toBe(false);
      },
    );
  });
});

describe("зіставлення чека з коморою", () => {
  it("findPantryMatch не кидає, детермінований, і лишається тим самим при перемішуванні комори", () => {
    forAll(
      "матч чека",
      121,
      (r) => ({
        receipt: junk(r) || "Молоко",
        pantry: Array.from({ length: Math.floor(r() * 6) }, () => ({
          name: junk(r) || "молоко",
        })),
      }),
      ({ receipt, pantry }) => {
        const hit = findPantryMatch(receipt, pantry);
        expect(hit === null || pantry.includes(hit)).toBe(true);
        const idx = buildPantryIndex(pantry);
        expect(findPantryMatch(receipt, idx)).toBe(hit);
        const reversed = [...pantry].reverse();
        const back = findPantryMatch(receipt, reversed);
        // Дублі з однаковим ключем дають однаковий кандидат лише за назвою.
        expect(back === null ? null : back.name).toBe(
          hit === null ? null : hit.name,
        );
      },
    );
  });
});

describe("список покупок: злиття", () => {
  const NAMES = ["Молоко", "молоко ", "Цибуля", "Яйця"];
  const QTY = [
    "",
    "500 мл",
    "1 л",
    "2 шт",
    "0.25 шт",
    "0.2 шт",
    "300 г",
    "1.2 кг",
    "за смаком",
  ];

  function genList(r: Rng): ShoppingList {
    return {
      categories: Array.from({ length: 1 + Math.floor(r() * 2) }, (_, c) => ({
        name: `Кат ${c}`,
        items: Array.from({ length: Math.floor(r() * 7) }, (_, i) => ({
          id: `i${c}_${i}`,
          name: pick(r, NAMES),
          quantity: pick(r, QTY),
          note: "",
          checked: r() < 0.3,
          source: pick(r, ["ai", "manual"] as const),
        })),
      })),
    };
  }

  it("normalizeShoppingList сходиться за два проходи і не пише NaN у текст", () => {
    forAll("список сходиться", 141, genList, (list) => {
      const twice = normalizeShoppingList(normalizeShoppingList(list));
      expect(normalizeShoppingList(twice)).toEqual(twice);
      for (const cat of twice.categories) {
        for (const it of cat.items)
          expect(`${it.name}${it.quantity}`).not.toMatch(
            /NaN|Infinity|undefined/,
          );
      }
    });
  });

  it("злиття не губить кількості: суми по вимірах зберігаються, різні та непарсибельні рядки лишаються", () => {
    forAll(
      "кількості не губляться",
      142,
      (r) => {
        const list = genList(r);
        const source = pick(r, ["ai", "manual"] as const);
        for (const cat of list.categories)
          for (const it of cat.items) it.source = source;
        return list;
      },
      (list) => {
        const out = normalizeShoppingList(list);
        const keyOf = (name: string): string => name.trim().toLowerCase();
        for (const cat of list.categories) {
          const items = cat.items.filter((x) => x.quantity);
          const outItems = out.categories
            .filter((c) => c.name === cat.name)
            .flatMap((c) => c.items)
            .filter((x) => keyOf(x.name) === "молоко");
          const sumIn: Record<string, number> = {};
          const sumOut: Record<string, number> = {};
          const rawIn = new Set<string>();
          for (const x of items.filter((y) => keyOf(y.name) === "молоко")) {
            const q = parseQuantity(x.quantity);
            const b = q ? toBase(q.value, q.unit) : null;
            if (b) sumIn[b.dimension] = (sumIn[b.dimension] ?? 0) + b.base;
            else rawIn.add(x.quantity);
          }
          for (const x of outItems) {
            const q = parseQuantity(x.quantity);
            const b = q ? toBase(q.value, q.unit) : null;
            if (b) sumOut[b.dimension] = (sumOut[b.dimension] ?? 0) + b.base;
            else rawIn.delete(x.quantity);
          }
          expect([...rawIn], "непарсибельні кількості зникли").toEqual([]);
          for (const dim of Object.keys(sumIn)) {
            expect(sumOut[dim] ?? 0, `вимір ${dim} зник`).toBeGreaterThan(0);
            // Крок показу: до 5 г/мл на злиття, до 1 шт.
            expect(
              Math.abs((sumOut[dim] ?? 0) - sumIn[dim]!),
            ).toBeLessThanOrEqual((dim === "count" ? 1 : 5) * cat.items.length);
          }
        }
      },
    );
  });

  it("різні за виміром кількості одного продукту не зливаються з втратою", () => {
    const merged = normalizeShoppingList({
      categories: [
        {
          name: "Молочне",
          items: [
            {
              id: "a",
              name: "Молоко",
              quantity: "300 г",
              note: "",
              checked: false,
            },
            {
              id: "b",
              name: "молоко",
              quantity: "500 мл",
              note: "",
              checked: false,
            },
          ],
        },
      ],
    });
    const quantities = merged.categories
      .flatMap((c) => c.items.map((x) => x.quantity))
      .sort();
    expect(quantities).toEqual(["300 г", "500 мл"]);
  });

  it("дві позиції «0.2 шт» не зливаються в «0 шт»", () => {
    const merged = normalizeShoppingList({
      categories: [
        {
          name: "Овочі",
          items: [
            {
              id: "a",
              name: "Цибуля",
              quantity: "0.2 шт",
              note: "",
              checked: false,
            },
            {
              id: "b",
              name: "цибуля",
              quantity: "0.2 шт",
              note: "",
              checked: false,
            },
          ],
        },
      ],
    });
    const only = merged.categories[0]!.items;
    expect(only).toHaveLength(1);
    expect(parseQuantity(only[0]!.quantity)?.value ?? 0).toBeGreaterThan(0);
  });
});
