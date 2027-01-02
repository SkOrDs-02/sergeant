import { describe, expect, it } from "vitest";
import {
  canonicalFoodKey,
  displayFoodName,
  matchFoodName,
  normalizeFoodName,
  normalizeUnit,
  parseLoosePantryText,
  PANTRY_AMBIGUOUS_QTY_THRESHOLD,
  type PantryItem,
} from "./pantryTextParser.js";

describe("normalizeFoodName", () => {
  it("trims and collapses whitespace", () => {
    expect(normalizeFoodName("  курка   філе ")).toBe("курка філе");
  });

  it("лишається аліасом match-нормалізації (сумісність з apps/mobile)", () => {
    expect(normalizeFoodName("Яготинське Молоко")).toBe(
      matchFoodName("Яготинське Молоко"),
    );
  });
});

describe("displayFoodName", () => {
  it("зберігає регістр брендів і власних назв", () => {
    expect(displayFoodName("Яготинське молоко")).toBe("Яготинське молоко");
    expect(displayFoodName("Coca-Cola Zero")).toBe("Coca-Cola Zero");
    expect(displayFoodName("Наша Ряба")).toBe("Наша Ряба");
  });

  it("прибирає лише зайві пробіли та хвостову пунктуацію", () => {
    expect(displayFoodName("  Курка   Філе ")).toBe("Курка Філе");
    expect(displayFoodName(",Хліб;")).toBe("Хліб");
  });

  it("порізаний однаково з match-ключем — різниця рівно у регістрі", () => {
    for (const raw of ["  Яготинське   молоко ", ",Coca-Cola;", "•Сіль"]) {
      expect(displayFoodName(raw).toLowerCase()).toBe(matchFoodName(raw));
    }
  });
});

describe("matchFoodName", () => {
  it("зводить різний регістр однієї назви до одного ключа", () => {
    expect(matchFoodName("Яготинське молоко")).toBe("яготинське молоко");
    expect(matchFoodName("ЯГОТИНСЬКЕ МОЛОКО")).toBe(
      matchFoodName("яготинське молоко"),
    );
  });
});

describe("normalizeUnit", () => {
  it("normalizes common units", () => {
    expect(normalizeUnit("гр")).toBe("г");
    expect(normalizeUnit("кг")).toBe("кг");
    expect(normalizeUnit("л")).toBe("л");
    expect(normalizeUnit("шт")).toBe("шт");
  });
});

describe("parseLoosePantryText", () => {
  it("parses qty+unit+name", () => {
    expect(parseLoosePantryText("2 яйця")).toEqual([
      { name: "яйця", qty: 2, unit: "шт", notes: null },
    ]);
    expect(parseLoosePantryText("200 г курка")).toEqual([
      { name: "курка", qty: 200, unit: "г", notes: null },
    ]);
    expect(parseLoosePantryText("0.5л молоко")).toEqual([
      { name: "молоко", qty: 0.5, unit: "л", notes: null },
    ]);
  });

  it("splits by commas/semicolons and newlines", () => {
    const items = parseLoosePantryText("яйця, рис;\nогірок");
    expect(items.map((x) => x.name)).toEqual(["яйця", "рис", "огірок"]);
  });

  // B7: розбір не має «зʼїдати» регістр — саме через це комора показувала
  // «qa молоко» замість «QA молоко 1л».
  it("зберігає введений регістр назви у всіх гілках розбору", () => {
    expect(parseLoosePantryText("QA молоко 1л")).toEqual([
      { name: "QA молоко", qty: 1, unit: "л", notes: null },
    ]);
    expect(parseLoosePantryText("1 л Яготинське молоко")).toEqual([
      { name: "Яготинське молоко", qty: 1, unit: "л", notes: null },
    ]);
    expect(parseLoosePantryText("Наша Ряба 2 шт")).toEqual([
      { name: "Наша Ряба", qty: 2, unit: "шт", notes: null },
    ]);
    // гілка «одне слово після числа = назва, не одиниця»
    expect(parseLoosePantryText("2 Яйця")).toEqual([
      { name: "Яйця", qty: 2, unit: "шт", notes: null },
    ]);
    // гілка без кількості взагалі
    expect(parseLoosePantryText("Coca-Cola, Сіль")).toEqual([
      { name: "Coca-Cola", qty: null, unit: null, notes: null },
      { name: "Сіль", qty: null, unit: null, notes: null },
    ]);
  });

  it("одиниця в верхньому регістрі все одно нормалізується", () => {
    expect(parseLoosePantryText("0.5Л Молоко")).toEqual([
      { name: "Молоко", qty: 0.5, unit: "л", notes: null },
    ]);
  });

  it("parses trailing quantity and auto-assigns шт", () => {
    expect(parseLoosePantryText("огірки 4")).toEqual([
      { name: "огірки", qty: 4, unit: "шт", notes: null },
    ]);
    expect(parseLoosePantryText("яйця 3 шт")).toEqual([
      { name: "яйця", qty: 3, unit: "шт", notes: null },
    ]);
  });

  // Регресії браузерного аудиту 2026-09-01. Кома в українському записі
  // числа двозначна, і сліпий спліт по ній робив із ОДНОГО введеного
  // рядка ДВА записи в коморі, один з яких був товаром на імʼя «%».
  describe("десяткова кома не є роздільником списку", () => {
    it("«Йогурт … 2,2%» лишається однією позицією без фантомного «%»", () => {
      expect(
        parseLoosePantryText("Йогурт Галичина Карпатський чорниця 2,2%"),
      ).toEqual([
        {
          name: "Йогурт Галичина Карпатський чорниця",
          qty: null,
          unit: null,
          notes: null,
        },
      ]);
    });

    it("кома все ще ділить список, коли з якогось боку не цифра", () => {
      expect(parseLoosePantryText("молоко, яйця 3")).toEqual([
        { name: "молоко", qty: null, unit: null, notes: null },
        { name: "яйця", qty: 3, unit: "шт", notes: null },
      ]);
      expect(parseLoosePantryText("огірок 2, яйця")).toEqual([
        { name: "огірок", qty: 2, unit: "шт", notes: null },
        { name: "яйця", qty: null, unit: null, notes: null },
      ]);
    });

    it("десяткова кома з одиницею дає дробову кількість", () => {
      expect(parseLoosePantryText("молоко 1,5 л")).toEqual([
        { name: "молоко", qty: 1.5, unit: "л", notes: null },
      ]);
    });
  });

  describe("негодяща кількість не стає частиною назви", () => {
    it.each([
      ["Молоко -5 г", "Молоко"],
      ["Сіль 1e9 г", "Сіль"],
      ["Цукор 0 г", "Цукор"],
    ])("«%s» → назва «%s» без кількості", (raw, name) => {
      expect(parseLoosePantryText(raw)).toEqual([
        { name, qty: null, unit: null, notes: null },
      ]);
    });

    it("побутова велика кількість лишається дозволеною", () => {
      expect(parseLoosePantryText("цукор 50000 г")).toEqual([
        { name: "цукор", qty: 50000, unit: "г", notes: null },
      ]);
    });

    it.each(["100001 десятків яєць", "Яйця 100001 десятків"])(
      "застосовує межу кількості після переведення десятків у штуки: %s",
      (input) => {
        expect(parseLoosePantryText(input)).toEqual([
          expect.objectContaining({ qty: null, unit: null }),
        ]);
      },
    );

    it("імпортує дробові й тисячні кількості з різних рядків списку", () => {
      expect(
        parseLoosePantryText(
          "2 1/2 десятка яєць;\nБорошно 1 250 г, Молоко 0,5 л",
        ),
      ).toEqual([
        { name: "яєць", qty: 25, unit: "шт", notes: null },
        { name: "Борошно", qty: 1250, unit: "г", notes: null },
        { name: "Молоко", qty: 0.5, unit: "л", notes: null },
      ]);
    });

    it("приймає рівно граничну кількість у штуках після перерахунку", () => {
      expect(parseLoosePantryText("Яйця 100000 десятків")).toEqual([
        { name: "Яйця", qty: 1_000_000, unit: "шт", notes: null },
      ]);
    });
  });

  describe("відсоток це жирність, а не одиниця й не назва", () => {
    it("«2 %» не породжує безіменний запис", () => {
      expect(parseLoosePantryText("2 %")).toEqual([]);
    });

    it("одиниця «%» не доїжджає до позиції комори", () => {
      expect(normalizeUnit("%")).toBeNull();
      // Жирність числом не є: «сметана 20%» це сметана, а не 20 чогось.
      expect(parseLoosePantryText("сметана 20 %")).toEqual([
        { name: "сметана", qty: null, unit: null, notes: null },
      ]);
    });
  });
  // UX-4 (аудит 2026-09-01): голе хвостове число без одиниці ≥ порога — це
  // здогадка, не факт. Founder-рішення: перепитувати, а не мовчки ставити
  // «шт». Нижче порога поведінка НЕ змінюється (регресія на «Coca-Cola 2» /
  // «Яйця 10» нижче в тому самому describe).
  describe("ambiguousQty (UX-4)", () => {
    it("flags a bare trailing number at/above the threshold as ambiguous", () => {
      expect(parseLoosePantryText("Нутелла 350")).toEqual([
        {
          name: "Нутелла",
          qty: 350,
          unit: "шт",
          notes: null,
          ambiguousQty: true,
        },
      ]);
      expect(
        parseLoosePantryText(`Цукор ${PANTRY_AMBIGUOUS_QTY_THRESHOLD}`),
      ).toEqual([
        {
          name: "Цукор",
          qty: PANTRY_AMBIGUOUS_QTY_THRESHOLD,
          unit: "шт",
          notes: null,
          ambiguousQty: true,
        },
      ]);
    });

    it("does not flag one below the threshold", () => {
      expect(
        parseLoosePantryText(`Цукор ${PANTRY_AMBIGUOUS_QTY_THRESHOLD - 1}`),
      ).toEqual([
        {
          name: "Цукор",
          qty: PANTRY_AMBIGUOUS_QTY_THRESHOLD - 1,
          unit: "шт",
          notes: null,
        },
      ]);
    });

    // Регресія: обидва приклади з живого репро (edge/Q4) лишаються тихими.
    it("regression: small counts and explicit units never get flagged", () => {
      expect(parseLoosePantryText("Coca-Cola 2")).toEqual([
        { name: "Coca-Cola", qty: 2, unit: "шт", notes: null },
      ]);
      expect(parseLoosePantryText("Яйця 10")).toEqual([
        { name: "Яйця", qty: 10, unit: "шт", notes: null },
      ]);
      expect(parseLoosePantryText("рис 2 кг")).toEqual([
        { name: "рис", qty: 2, unit: "кг", notes: null },
      ]);
    });

    it("an explicit unit is never ambiguous even above the threshold", () => {
      expect(parseLoosePantryText("Борошно 500 г")).toEqual([
        { name: "Борошно", qty: 500, unit: "г", notes: null },
      ]);
    });

    // "N <назва>" завжди рахує предмети, а не вагу — навіть при великому N.
    it("leading count-of-items form ('2 яйця') is never ambiguous", () => {
      expect(parseLoosePantryText("150 огірків")).toEqual([
        { name: "огірків", qty: 150, unit: "шт", notes: null },
      ]);
    });
  });
});

describe("canonicalFoodKey", () => {
  it("maps plural/genitive forms to canonical", () => {
    expect(canonicalFoodKey("огірки")).toBe("огірок");
    expect(canonicalFoodKey("огірків")).toBe("огірок");
    expect(canonicalFoodKey("помідори")).toBe("помідор");
    expect(canonicalFoodKey("яйця")).toBe("яйце");
  });

  it("passes through unknown single words", () => {
    expect(canonicalFoodKey("кіноа")).toBe("кіноа");
  });

  it("застосовує стемінг лише до слів із достатньою довжиною основи", () => {
    expect(canonicalFoodKey("абрикосами")).toBe(canonicalFoodKey("абрикос"));
    expect(canonicalFoodKey("чаями")).toBe("чаями");
  });

  it("нечутливий до регістру — «Яготинське молоко» зіставляється з нижнім", () => {
    expect(canonicalFoodKey("Яготинське молоко")).toBe(
      canonicalFoodKey("яготинське молоко"),
    );
    expect(canonicalFoodKey("Огірки")).toBe("огірок");
  });
});

describe("parseLoosePantryText: закритий словник одиниць і «людські» записи", () => {
  const one = (raw: string) => parseLoosePantryText(raw)[0];
  const item = (
    name: string,
    qty: number | null,
    unit: string | null,
  ): PantryItem => ({ name, qty, unit, notes: null });

  it.each([
    ["2 великі яблука", item("великі яблука", 2, "шт")],
    ["3 курячі грудки", item("курячі грудки", 3, "шт")],
    ["2x500г молоко", item("молоко", 1000, "г")],
    ["2х500 г молоко", item("молоко", 1000, "г")],
    ["2 л. молока", item("молока", 2, "л")],
    ["1 000 г цукру", item("цукру", 1000, "г")],
    ["5-6 яблук", item("яблук", 5, "шт")],
    ["1/2 кг сиру", item("сиру", 0.5, "кг")],
    ["1 1/2 кг сиру", item("сиру", 1.5, "кг")],
    ["хліб 1шт.", item("хліб", 1, "шт")],
    ["молоко: 1 л", item("молоко", 1, "л")],
    ["Rice 1 kg", item("Rice", 1, "кг")],
    ["Вода 1.5 L", item("Вода", 1.5, "л")],
    ["3 банки консервів", item("консервів", 3, "банка")],
    ["2 десятки яєць", item("яєць", 20, "шт")],
    ["молоко 2x500 мл", item("молоко", 1000, "мл")],
  ])("«%s»", (raw, expected) => {
    expect(parseLoosePantryText(raw)).toEqual([expected]);
  });

  it("голе «200 г» без назви відхиляється (товару «г» немає)", () => {
    expect(parseLoosePantryText("200 г")).toEqual([]);
    expect(parseLoosePantryText("2 шт")).toEqual([]);
  });

  it("слово не зі словника лишається в назві, а не стає одиницею", () => {
    expect(one("Coca-Cola 2 Zero")).toEqual(
      item("Coca-Cola 2 Zero", null, null),
    );
  });

  it("список через кому не ламається разом із новими правилами", () => {
    expect(parseLoosePantryText("2 великі яблука, молоко 1,5 л")).toEqual([
      item("великі яблука", 2, "шт"),
      item("молоко", 1.5, "л"),
    ]);
  });
});

describe("normalizeUnit: латиниця й форми слів", () => {
  it.each([
    ["g", "г"],
    ["KG", "кг"],
    ["ml", "мл"],
    ["L", "л"],
    ["л.", "л"],
    ["шт.", "шт"],
    ["пляшки", "пляшка"],
    ["банок", "банка"],
  ])("«%s» → «%s»", (raw, expected) => {
    expect(normalizeUnit(raw)).toBe(expected);
  });
});

describe("parseLoosePantryText: канонізація лише в позиції кількості", () => {
  const p = (raw: string) => parseLoosePantryText(raw);
  const row = (name: string, qty: number | null, unit: string | null) => ({
    name,
    qty,
    unit,
    notes: null,
  });

  it.each([
    ["Омега 3-6-9 1 уп", row("Омега 3-6-9", 1, "уп")],
    ["суміш 0-6 міс 400 г", row("суміш 0-6 міс", 400, "г")],
    ["молоко 2024-11-05 1 л", row("молоко 2024-11-05", 1, "л")],
    ["сир 45/50% 200 г", row("сир 45/50%", 200, "г")],
    ["кефір 12/05 1 л", row("кефір 12/05", 1, "л")],
    ["вода 24/7 2 л", row("вода 24/7", 2, "л")],
    ["кава 1:1 200 г", row("кава 1:1", 200, "г")],
  ])("назва лишається дослівною: «%s»", (raw, expected) => {
    expect(p(raw)).toEqual([expected]);
  });

  it("двокрапка прибирається лише як роздільник «назва: кількість»", () => {
    expect(p("молоко: 1 л")).toEqual([row("молоко", 1, "л")]);
  });

  it("«хліб 1 буханка» і «Сир 1/4 головки» мають кількість", () => {
    expect(p("хліб 1 буханка")).toEqual([row("хліб", 1, "буханка")]);
    expect(p("Сир 1/4 головки")).toEqual([row("Сир", 0.25, "головка")]);
  });

  it("«МО» не одиниця: назва лишається повною, кількості немає", () => {
    expect(p("вітамін D3 2000 МО")).toEqual([
      row("вітамін D3 2000 МО", null, null),
    ]);
  });

  it("свідомо: «2 200 мл» — це тисячі (2200), бо хвіст рівно 3 цифри й одиниця", () => {
    expect(p("сік 2 200 мл")).toEqual([row("сік", 2200, "мл")]);
  });

  it("«12/24 кава» — не дріб (знаменник > 16)", () => {
    expect(p("12/24 кава")).toEqual([row("12/24 кава", null, null)]);
  });

  it("дефісні назви не ріжуться: «7-up 2 л», «5 L-карнітин»", () => {
    expect(p("7-up 2 л")).toEqual([row("7-up", 2, "л")]);
    expect(p("5 L-карнітин")).toEqual([row("L-карнітин", 5, "шт")]);
  });
});
