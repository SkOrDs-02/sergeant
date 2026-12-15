import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  mapReceiptItemToCategory,
  suggestSplitsFromReceiptItems,
  type ReceiptItemForSplit,
} from "./receiptSplitSuggestion";

const NAMES = [
  "Молоко 2.6% 900г",
  "Пиво Львівське 0,5л",
  "Цигарки Marlboro",
  "Зубна паста Colgate",
  "Пакет-майка",
  "Хліб житній",
  "Вино ігристе брют",
  "Порошок пральний",
];

const itemArb: fc.Arbitrary<ReceiptItemForSplit> = fc.record({
  name: fc.oneof(fc.constantFrom(...NAMES), fc.string({ maxLength: 30 })),
  categorySlug: fc.option(
    fc.constantFrom(
      "tobacco",
      "alco-drinks",
      "hygiene",
      "household",
      "dairy",
      "",
    ),
    { nil: null },
  ),
  // Позиції зі знижкою чи сторно (нуль, мінус) і зіпсовані ціни теж приходять.
  priceKop: fc.oneof(
    { weight: 8, arbitrary: fc.integer({ min: 1, max: 5_000_000 }) },
    { weight: 1, arbitrary: fc.integer({ min: -100_000, max: 0 }) },
    {
      weight: 1,
      arbitrary: fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY),
    },
  ),
});

describe("suggestSplitsFromReceiptItems: розбивка сумується в total", () => {
  it("сума часток і кількість позицій збігаються з валідними позиціями", () => {
    fc.assert(
      fc.property(fc.array(itemArb, { maxLength: 60 }), (items) => {
        const s = suggestSplitsFromReceiptItems(items);
        const valid = items.filter(
          (i) => Number.isFinite(i.priceKop) && i.priceKop > 0,
        );
        const expected = valid.reduce((acc, i) => acc + i.priceKop, 0);
        expect(s.totalKop).toBe(expected);
        expect(s.splits.reduce((acc, p) => acc + p.amountKop, 0)).toBe(
          expected,
        );
        expect(s.splits.reduce((acc, p) => acc + p.itemCount, 0)).toBe(
          valid.length,
        );
        for (const p of s.splits) {
          expect(Number.isSafeInteger(p.amountKop)).toBe(true);
          expect(p.amountKop).toBeGreaterThan(0);
        }
        expect(new Set(s.splits.map((p) => p.categoryId)).size).toBe(
          s.splits.length,
        );
        expect(s.singleCategory).toBe(s.splits.length <= 1);
      }),
    );
  });

  it("не залежить від порядку позицій у чеку", () => {
    fc.assert(
      fc.property(fc.array(itemArb, { maxLength: 40 }), (items) => {
        const reversed = [...items].reverse();
        expect(suggestSplitsFromReceiptItems(reversed)).toEqual(
          suggestSplitsFromReceiptItems(items),
        );
      }),
    );
  });

  it("частки впорядковані за спаданням суми", () => {
    fc.assert(
      fc.property(fc.array(itemArb, { maxLength: 40 }), (items) => {
        const { splits } = suggestSplitsFromReceiptItems(items);
        for (let i = 1; i < splits.length; i++) {
          expect(
            (splits[i - 1] as { amountKop: number }).amountKop,
          ).toBeGreaterThanOrEqual(
            (splits[i] as { amountKop: number }).amountKop,
          );
        }
      }),
    );
  });
});

describe("mapReceiptItemToCategory: ворожі назви", () => {
  // Назва позиції приходить ззовні, тож довжину не обмежено нічим. Стеля
  // щедра: на 20k символів лінійний мапер укладається в мілісекунди.
  it.each([
    ["повтор кореня зі зворотним пошуком", "серветк".repeat(3_000)],
    ["довгі пробіли між словами", `гель${" ".repeat(20_000)}для душу`],
    ["змішані кирилиця й латиниця", "ab вино ".repeat(2_500)],
    ["лише розділові знаки", "-.,;:!?".repeat(3_000)],
  ])("%s: відповідь за розумний час", (_label, name) => {
    const started = performance.now();
    const category = mapReceiptItemToCategory({ name, priceKop: 1 });
    expect(typeof category).toBe("string");
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("будь-яка назва дає одну з відомих категорій", () => {
    const known = new Set([
      "groceries",
      "health",
      "shopping",
      "smoking",
      "alcohol",
    ]);
    fc.assert(
      fc.property(
        fc.string({ maxLength: 200 }),
        fc.option(fc.string(), { nil: null }),
        (name, slug) => {
          expect(
            known.has(
              mapReceiptItemToCategory({
                name,
                categorySlug: slug,
                priceKop: 1,
              }),
            ),
          ).toBe(true);
        },
      ),
    );
  });

  // Назва, яка прямо заперечує алкоголь, не має лягати в «Алкоголь»: про це
  // каже коментар біля регексу, але слово «пиво» само по собі перемагало.
  it.each([
    "Пиво безалкогольне Heineken 0.0 0,5л",
    "Вино безалкогольне червоне",
    "Пиво Оболонь безалкогольне",
    "Напій безалкогольний",
    "Пиво Stella Artois б/а 0,5л",
  ])("«%s» не алкоголь, і зі слагом пива теж", (name) => {
    expect(mapReceiptItemToCategory({ name, priceKop: 1 })).not.toBe("alcohol");
    expect(
      mapReceiptItemToCategory({ name, priceKop: 1, categorySlug: "pyvo" }),
    ).not.toBe("alcohol");
  });

  it.each(["Пиво Львівське світле", "Вино біле сухе", "Горілка 0,5л"])(
    "«%s» лишається алкоголем",
    (name) => {
      expect(mapReceiptItemToCategory({ name, priceKop: 1 })).toBe("alcohol");
    },
  );
});
