import { describe, expect, it } from "vitest";
import {
  getCategory,
  getExpenseCategoryForTransaction,
  getIncomeCategory,
  getIncomeCategoryForTransaction,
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
    // ...і всередині складеного слова (ліва межа лише для коротких коренів).
    expect(keywordMatches("мегапродукт", "продукт")).toBe(true);
    expect(keywordMatches("нафтогаз україни", "нафтогаз")).toBe(true);
    // 4-символьні корені з явною правою межею.
    expect(keywordMatches("виноград", "вино")).toBe(false);
    expect(keywordMatches("кафедра", "кафе")).toBe(false);
    expect(keywordMatches("у кафе", "кафе")).toBe(true);
    expect(keywordMatches("вином", "вино")).toBe(true);
    // Цифри після кореня межі не ламають.
    expect(keywordMatches("wog123", "wog")).toBe(true);
    // Межа вже в самому слові.
    expect(keywordMatches("моя зп", " зп")).toBe(true);
    expect(keywordMatches("h&m kyiv", "h&m")).toBe(true);
  });
});

describe("getCategory — таблиця описів (регресії категоризації 2026-11-29)", () => {
  it.each([
    // складені назви комуналки
    ["Нафтогаз України", 4900, "utilities"],
    ["Нафтогаз", 0, "utilities"],
    ["Київгаз", 4900, "utilities"],
    ["Київгаз", 0, "utilities"],
    ["Газпостачання", 4900, "utilities"],
    ["Київводоканал", 4900, "utilities"],
    ["Київтеплоенерго", 0, "utilities"],
    ["ДТЕК", 0, "utilities"],
    ["Обленерго", 0, "utilities"],
    ["Оплата за газ", 0, "utilities"],
    // бренд підписки сильніший за MCC магазину ПЗ
    ["APPLE.COM/BILL", 5734, "subscriptions"],
    ["Google Play", 5734, "subscriptions"],
    ["OpenAI *ChatGPT Subscr", 5734, "ai"],
    ["OpenRouter", 5818, "ai"],
    ["LINK.COM* OPENROUTER,", 5818, "ai"],
    ["CLAUDE.AI SUBSCRIPTION", 5734, "ai"],
    ["Anthropic", 5818, "ai"],
    ["CURSOR, AI POWERED IDE", 5734, "ai"],
    ["SUNO INC", 5818, "ai"],
    ["GROK", 5818, "ai"],
    // бренди ШІ мають межі слова: чужа назва з тим самим коренем не ШІ
    ["SUNOCO", 0, "other"],
    ["PRECURSOR LAB", 0, "other"],
    ["GROKHOT", 0, "other"],
    ["Netflix", 4899, "subscriptions"],
    // пошта й курʼєри (2026-12-16): ключові слова і MCC 4215 / 9402
    ["Нова пошта", 4215, "delivery"],
    ["Нова пошта", 0, "delivery"],
    ["NOVA POSHTA", 5999, "delivery"],
    ["Укрпошта", 9402, "delivery"],
    ["MEEST EXPRESS", 0, "delivery"],
    ["DHL EXPRESS", 4215, "delivery"],
    ["Steam", 5734, "subscriptions"],
    ["MEGOGO", 0, "subscriptions"],
    ["SWEET.TV", 0, "subscriptions"],
    ["Apple Store", 5732, "shopping"],
    ["Apple Store", 5734, "shopping"],
    ["Магазин одягу", 5651, "shopping"],
    // хибні збіги коротких коренів
    ["Газета", 0, "other"],
    ["Газета", 5994, "other"],
    ["Курс валют", 0, "other"],
    ["Ковбаски Салямі Стік", 5411, "food"],
    ["Ковбаски Салямі Стік", 0, "other"],
    ["Виноград", 0, "other"],
    ["Кафедра", 0, "other"],
    // слова, які мають далі ловитись
    ["Вино червоне", 0, "alcohol"],
    ["вина", 0, "alcohol"],
    ["Кафе Львів", 0, "restaurant"],
    ["Обід у кафе", 0, "restaurant"],
    ["Продукти", 0, "food"],
    ["Оплата продуктів", 0, "food"],
    ["Мегапродукт", 0, "food"],
    ["Аптека", 0, "health"],
    ["В аптеці", 0, "health"],
    ["Аптеки", 0, "health"],
    ["Таксі", 0, "transport"],
    ["SILPO123", 0, "food"],
    ["АТБ-МАРКЕТ", 0, "food"],
    ["WOG123", 0, "transport"],
  ])("«%s» (MCC %i) → %s", (desc, mcc, expected) => {
    expect(getCategory(desc, mcc).id).toBe(expected);
  });
});

describe("getIncomeCategory — соціальні виплати та хибні збіги", () => {
  it.each([
    ["Соцвиплата", "pension"],
    ["Соціальна допомога", "pension"],
    ["Субсидія", "pension"],
    ["Асоціація ОСББ", "other-income"],
    ["Соцький Іван", "other-income"],
  ])("«%s» → %s", (desc, expected) => {
    expect(getIncomeCategory(desc).id).toBe(expected);
  });
});

describe("getIncomeCategory: точна фраза сильніша за «виплата» й «повернення»", () => {
  it.each([
    ["Соціальна виплата", "pension"],
    ["Соц. виплата", "pension"],
    ["Виплата пенсії", "pension"],
    ["Пенсійна виплата", "pension"],
    ["Виплата кешбеку", "cashback"],
    ["Заробітна плата", "salary"],
    ["Виплата за листопад", "salary"],
    ["Повернення боргу", "other-income"],
    ["Повернення депозиту", "other-income"],
    ["Виплата відсотків", "other-income"],
    ["Повернення коштів", "cashback"],
    ["Подарунок від мами", "gift"],
    ["Подарункова картка", "other-income"],
  ])("«%s» → %s", (desc, expected) => {
    expect(getIncomeCategory(desc).id).toBe(expected);
  });
});

describe("getIncomeCategoryForTransaction — маркер повернення", () => {
  const tx = { id: "r1", amount: 40_000, description: "Повернення коштів" };

  it("маркер refund:<кат> дає мітку «Повернення», а не «Кешбек»", () => {
    expect(getIncomeCategoryForTransaction(tx, null).id).toBe("cashback");
    for (const marker of ["refund:food", "refund:shopping|prev:in_salary"]) {
      expect(getIncomeCategoryForTransaction(tx, marker)).toMatchObject({
        id: "refund",
        label: "Повернення",
      });
    }
  });

  it("звичайна явна категорія не зачеплена", () => {
    expect(getIncomeCategoryForTransaction(tx, "in_salary").id).toBe("salary");
  });
});
