/**
 * Last validated: 2026-12-16
 * Status: Active
 *
 * Крок 5 каскаду: коли рішення моделі діє, а коли сильніший доказ його
 * перебиває (спека finyk-smart-categorization, § Верифікація, пункт 2).
 */
import { describe, expect, it } from "vitest";
import {
  incomePayerModelKey,
  isIncomeMerchantModelKey,
  isMerchantModelDecisionDue,
  isWeakMerchantModelDecision,
  MERCHANT_MODEL_CATEGORY_IDS,
  MERCHANT_MODEL_INCOME_CATEGORY_IDS,
  MERCHANT_MODEL_WEAK_REASK_MS,
  merchantKeyNeedingModel,
  merchantModelKeyOfTransaction,
  merchantModelVerdict,
  type MerchantModelDecisions,
} from "./merchantModelCategory";
import { withMerchantRuleOverrides } from "./merchantRuleOverrides";
import { buildMerchantRuleIndex, type MerchantRule } from "./merchantRules";

const opaque = { id: "t1", description: "ТОВ Вектор Плюс", amount: -50000 };

describe("повторна категоризація", () => {
  it("перепитує слабку відповідь рівно через 14 днів", () => {
    const receivedAt = Date.parse("2026-12-01T12:00:00Z");
    const weak = { categoryId: "food", confidence: 0.49, receivedAt };
    const due = receivedAt + MERCHANT_MODEL_WEAK_REASK_MS;
    expect(isMerchantModelDecisionDue(weak, due - 1)).toBe(false);
    expect(isMerchantModelDecisionDue(weak, due)).toBe(true);
    expect(isMerchantModelDecisionDue({ ...weak, confidence: 0.5 }, due)).toBe(
      false,
    );
    expect(
      isWeakMerchantModelDecision({ categoryId: "other", confidence: 0.99 }),
    ).toBe(true);
    expect(
      isMerchantModelDecisionDue(
        { categoryId: "other", confidence: 0.99 },
        due,
      ),
    ).toBe(true);
  });

  it("пропускає нульову операцію й не підставляє рішення іншого мерчанта", () => {
    const invalid = { ...opaque, amount: 0 };
    expect(merchantModelKeyOfTransaction(invalid)).toBe("");
    expect(merchantKeyNeedingModel(invalid, null, null)).toBe("");
    expect(
      merchantModelVerdict(
        opaque,
        { unrelated: { categoryId: "food", confidence: 1 } },
        null,
        null,
      ),
    ).toBeNull();
  });
});

const decisions = (
  categoryId: string,
  confidence: number,
): MerchantModelDecisions => ({
  "тов вектор плюс": { categoryId, confidence },
});

const rule: MerchantRule = {
  id: "mr_1",
  kind: "expense",
  merchantKey: "тов вектор плюс",
  categoryId: "home",
  label: "ТОВ Вектор Плюс",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

describe("merchantKeyNeedingModel", () => {
  it("банківська витрата в «Іншому» потребує моделі", () => {
    expect(merchantKeyNeedingModel(opaque, null, null)).toBe("тов вектор плюс");
  });

  it("MCC, слово, override, правило і ручний запис моделі не потребують", () => {
    expect(
      merchantKeyNeedingModel({ ...opaque, mcc: 8043 } as never, null, null),
    ).toBe("");
    expect(
      merchantKeyNeedingModel(
        { ...opaque, description: "Люксоптика" },
        null,
        null,
      ),
    ).toBe("");
    expect(merchantKeyNeedingModel(opaque, "food", null)).toBe("");
    expect(
      merchantKeyNeedingModel(opaque, null, buildMerchantRuleIndex([rule])),
    ).toBe("");
    expect(
      merchantKeyNeedingModel({ ...opaque, manual: true }, null, null),
    ).toBe("");
  });
});

describe("надходження від компаній (2026-12-16)", () => {
  const income = {
    id: "i1",
    description: 'Від: ТОВ "ІНЖУР КЕПІТАЛ"',
    amount: 120000,
  };

  it("ключ платника береться після маркера і має префікс in:", () => {
    expect(incomePayerModelKey('Від: ТОВ "ІНЖУР КЕПІТАЛ"')).toBe(
      "in:тов інжур кепітал",
    );
    expect(incomePayerModelKey("Відправник: ФОП Коваль О.")).toBe(
      "in:фоп коваль",
    );
    expect(incomePayerModelKey("ТОВ Епам Системз")).toBe("in:тов епам системз");
    expect(incomePayerModelKey('Від: ТОВ"ІНЖУР КЕПІТАЛ"')).toBe(
      "in:тов інжур кепітал",
    );
    expect(merchantKeyNeedingModel(income, null, null)).toBe(
      "in:тов інжур кепітал",
    );
  });

  it("переказ від людини, слова надходжень і override моделі не йдуть", () => {
    expect(incomePayerModelKey("Від: Олена Ш.")).toBe("");
    expect(incomePayerModelKey("Переказ від Олега")).toBe("");
    expect(
      merchantKeyNeedingModel(
        { ...income, description: "Від: Олена Ш." },
        null,
        null,
      ),
    ).toBe("");
    expect(
      merchantKeyNeedingModel(
        { ...income, description: "Від: ТОВ Ромашка, зарплата" },
        null,
        null,
      ),
    ).toBe("");
    expect(merchantKeyNeedingModel(income, "salary", null)).toBe("");
    expect(
      merchantKeyNeedingModel({ ...income, manual: true }, null, null),
    ).toBe("");
  });

  it("вердикт надходження бере свій перелік і не плутається з витратою", () => {
    const own: MerchantModelDecisions = {
      "in:тов інжур кепітал": { categoryId: "in_assets", confidence: 0.85 },
      "тов інжур кепітал": { categoryId: "food", confidence: 0.95 },
    };
    expect(merchantModelVerdict(income, own, null, null)).toEqual({
      kind: "income",
      categoryId: "in_assets",
      confidence: 0.85,
      auto: true,
    });
    expect(
      merchantModelVerdict(
        income,
        { "in:тов інжур кепітал": { categoryId: "food", confidence: 0.9 } },
        null,
        null,
      ),
    ).toBeNull();
    expect(MERCHANT_MODEL_INCOME_CATEGORY_IDS).not.toContain("other-income");
    expect(MERCHANT_MODEL_INCOME_CATEGORY_IDS).not.toContain("debt-income");
    expect(isIncomeMerchantModelKey("in:тов х")).toBe(true);
  });

  it("впевнене рішення про надходження стає виведеним записом", () => {
    const derived = withMerchantRuleOverrides([income], {}, null, [], {
      "in:тов інжур кепітал": { categoryId: "salary", confidence: 0.9 },
    });
    expect(derived).toEqual({ i1: "salary" });
  });
});

describe("merchantModelVerdict", () => {
  it("0,8 ставить категорію сама, 0,79 лише підказує", () => {
    expect(
      merchantModelVerdict(opaque, decisions("health", 0.8), null, null),
    ).toEqual({
      kind: "expense",
      categoryId: "health",
      confidence: 0.8,
      auto: true,
    });
    expect(
      merchantModelVerdict(opaque, decisions("health", 0.79), null, null)?.auto,
    ).toBe(false);
  });

  it("«Інше» і категорії поза переліком моделі не діють", () => {
    expect(
      merchantModelVerdict(opaque, decisions("other", 0.9), null, null),
    ).toBeNull();
    expect(
      merchantModelVerdict(opaque, decisions("debt", 0.9), null, null),
    ).toBeNull();
    expect(MERCHANT_MODEL_CATEGORY_IDS).not.toContain("p2p_transfer");
    expect(MERCHANT_MODEL_CATEGORY_IDS).not.toContain("internal_transfer");
  });

  it("override і правило мерчанта перемагають модель", () => {
    expect(
      merchantModelVerdict(opaque, decisions("health", 0.95), "food", null),
    ).toBeNull();
    expect(
      merchantModelVerdict(
        opaque,
        decisions("health", 0.95),
        null,
        buildMerchantRuleIndex([rule]),
      ),
    ).toBeNull();
  });
});

describe("withMerchantRuleOverrides з рішеннями моделі", () => {
  it("впевнене рішення стає виведеним записом, невпевнене ні", () => {
    expect(
      withMerchantRuleOverrides(
        [opaque],
        {},
        null,
        [],
        decisions("health", 0.9),
      ),
    ).toEqual({
      t1: "health",
    });
    const empty = {};
    expect(
      withMerchantRuleOverrides(
        [opaque],
        empty,
        null,
        [],
        decisions("health", 0.5),
      ),
    ).toBe(empty);
  });

  it("правило мерчанта сильніше за модель", () => {
    expect(
      withMerchantRuleOverrides(
        [opaque],
        {},
        buildMerchantRuleIndex([rule]),
        [],
        decisions("health", 0.9),
      ),
    ).toEqual({ t1: "home" });
  });

  it("без правил і рішень повертає ту саму мапу", () => {
    const map = { x: "food" };
    expect(withMerchantRuleOverrides([opaque], map, null, [], {})).toBe(map);
  });
});
