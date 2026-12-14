/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Крок 5 каскаду: коли рішення моделі діє, а коли сильніший доказ його
 * перебиває (спека finyk-smart-categorization, § Верифікація, пункт 2).
 */
import { describe, expect, it } from "vitest";
import {
  MERCHANT_MODEL_CATEGORY_IDS,
  merchantKeyNeedingModel,
  merchantModelVerdict,
  type MerchantModelDecisions,
} from "./merchantModelCategory";
import { withMerchantRuleOverrides } from "./merchantRuleOverrides";
import { buildMerchantRuleIndex, type MerchantRule } from "./merchantRules";

const opaque = { id: "t1", description: "ТОВ Вектор Плюс", amount: -50000 };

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

  it("MCC, слово, override, правило, ручний запис і дохід моделі не потребують", () => {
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
    expect(
      merchantKeyNeedingModel({ ...opaque, amount: 50000 }, null, null),
    ).toBe("");
  });
});

describe("merchantModelVerdict", () => {
  it("0,8 ставить категорію сама, 0,79 лише підказує", () => {
    expect(
      merchantModelVerdict(opaque, decisions("health", 0.8), null, null),
    ).toEqual({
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
