import { describe, expect, it } from "vitest";
import {
  getCategory,
  getExpenseCategoryForTransaction,
  getIncomeCategory,
  keywordMatches,
} from "./categories";

describe("getCategory — поповнення банки", () => {
  // Звіт власника 2026-10-01: «Поповнення «На закриття боргів🙏»» −72,35
  // отримало «Борги та кредити», бо «боргів» ⊃ «борг» — ключове слово
  // зловило ІМʼЯ чужої банки, а не опис покупки. Саме поповнення чужої
  // банки — «Перекази людям» (рішення власника 4Б, 2026-10-01).
  it.each([
    "Поповнення «На закриття боргів🙏»",
    "поповнення «позика»",
    "Поповнення банки «Кредит на авто»",
    "Поповнення “Погашення боргу”",
    '  Поповнення "Loan"',
  ])(
    "«%s» не матчить ключові слова за імʼям банки → «Перекази людям»",
    (desc) => {
      expect(getCategory(desc, 0).id).toBe("p2p_transfer");
      // 4829 — MCC «переказ коштів»: у каталозі його немає (журнал 2026-09-12),
      // тож і з ним поповнення банки лишається переказом людині.
      expect(getCategory(desc, 4829).id).toBe("p2p_transfer");
    },
  );

  it("ключові слова борг/кредит працюють, коли опис не поповнення банки", () => {
    expect(getCategory("Погашення кредиту", 0).id).toBe("debt");
    expect(getCategory("Оплата боргу", 0).id).toBe("debt");
    expect(getCategory("Поповнення: борг Івану", 0).id).toBe("debt");
    // «Поповнення» без лапок — не імʼя банки: слово «кредит» у ньому моє.
    expect(getCategory("Поповнення кредитної картки", 0).id).toBe("debt");
  });

  it("MCC-мапа працює як і раніше: захищено лише матч за словами", () => {
    expect(getCategory("Поповнення «На закриття боргів🙏»", 6012).id).toBe(
      "debt",
    );
  });

  it("ручна перекатегоризація має найвищий пріоритет", () => {
    expect(getCategory("Поповнення «На закриття боргів🙏»", 0, "debt").id).toBe(
      "debt",
    );
    expect(getCategory("Поповнення «На закриття боргів🙏»", 0, "food").id).toBe(
      "food",
    );
  });

  it("транзакція з таким описом — «Перекази людям» і через getExpenseCategoryForTransaction", () => {
    const category = getExpenseCategoryForTransaction({
      description: "Поповнення «На закриття боргів🙏»",
      mcc: 0,
    });
    expect(category.id).toBe("p2p_transfer");
  });
});

describe("getCategory — MCC сильніший за слово, слова на межі слова", () => {
  // Звіт аудиту 2026-11-29: один цикл перевіряв і MCC, і слова, тож слово
  // ранішої категорії било MCC пізнішої, а `includes` ловив слово всередині
  // чужого.
  it.each([
    // [опис, MCC, очікувана категорія]
    ["Apple Store", 5732, "shopping"],
    ["Магазин одягу", 5651, "shopping"],
    ["Газета", 0, "other"],
    ["Газетний кіоск", 0, "other"],
    ["Ковбаски Салямі Стік", 0, "other"],
    ["Курс валют", 0, "other"],
    ["Оплата газу", 0, "utilities"],
    ["Газ", 0, "utilities"],
    ["Apple iCloud", 0, "subscriptions"],
    ["Курси англійської", 0, "education"],
    ["Онлайн курс Python", 0, "education"],
    ["IQOS Heets", 0, "smoking"],
    ["Магазин Сільпо", 0, "food"],
    ["АТБ-маркет", 0, "food"],
    ["Магазин", 5411, "food"],
    ["Зоомагазин", 5411, "pets"],
    ["Ветаптека", 5912, "pets"],
  ])("«%s» MCC %i → %s", (desc, mcc, expected) => {
    expect(getCategory(desc, mcc).id).toBe(expected);
  });

  it("MCC без слова в описі так само працює", () => {
    expect(getCategory("Невідомий мерчант", 5812).id).toBe("restaurant");
  });
});

describe("getIncomeCategory — слово на межі слова", () => {
  it.each([
    ["Асоціація ОСББ", "other-income"],
    ["Соц. нарахування", "pension"],
    ["Пенсія за жовтень", "pension"],
    ["Зарплата", "salary"],
    ["Зп за жовтень", "salary"],
    ["Кешбек Mono", "cashback"],
  ])("«%s» → %s", (desc, expected) => {
    expect(getIncomeCategory(desc).id).toBe(expected);
  });
});

describe("keywordMatches", () => {
  it("ліва межа обовʼязкова, права лише для коротких коренів", () => {
    expect(keywordMatches("асоціація", "соц")).toBe(false);
    expect(keywordMatches("газета", "газ")).toBe(false);
    expect(keywordMatches("газу", "газ")).toBe(true);
    expect(keywordMatches("оплата газом", "газ")).toBe(true);
    // Довгі корені приймають закінчення.
    expect(keywordMatches("продукти", "продукт")).toBe(true);
    expect(keywordMatches("мегапродукт", "продукт")).toBe(false);
    // Межа вже в самому слові.
    expect(keywordMatches("моя зп", " зп")).toBe(true);
    expect(keywordMatches("h&m kyiv", "h&m")).toBe(true);
  });
});
