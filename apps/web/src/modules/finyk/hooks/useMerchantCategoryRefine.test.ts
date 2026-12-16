// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { collectMerchantAskItems } from "./useMerchantCategoryRefine";

const base: Transaction = {
  id: "t1",
  amount: -10000,
  date: "2026-12-10",
  categoryId: "",
  type: "expense",
  source: "mono",
  time: 1_765_000_000,
  description: "ФОП Ковальчук Ірина",
  mcc: 7299,
  accountId: "a",
  manual: false,
  _source: "mono",
  _accountId: "a",
  _manual: false,
};

const collect = (
  transactions: Transaction[],
  txCategories: Record<string, string> = {},
) =>
  collectMerchantAskItems({
    transactions,
    txCategories,
    merchantRuleIndex: null,
    customCategories: [],
  });

describe("collectMerchantAskItems", () => {
  it("один запис на мерчанта, з першим описом і MCC", () => {
    const items = collect([
      base,
      { ...base, id: "t2", description: "ФОП Ковальчук Ірина 2" },
    ]);
    expect(items).toEqual([
      {
        merchantKey: "фоп ковальчук ірина",
        description: "ФОП Ковальчук Ірина",
        mcc: 7299,
      },
    ]);
  });

  it("не питає про те, що вже знає автоматика, override, переказ людини й ручне", () => {
    expect(
      collect([
        { ...base, id: "s", description: "Сільпо", mcc: 5411 },
        { ...base, id: "i", amount: 5000, description: "Від: Олена Ш." },
        { ...base, id: "m", _manual: true, manual: true },
      ]),
    ).toEqual([]);
    expect(collect([base], { t1: "beauty" })).toEqual([]);
  });

  it("надходження від компанії питається з ключем in: і kind income", () => {
    expect(
      collect([
        {
          ...base,
          id: "i",
          amount: 120000,
          description: 'Від: ТОВ "ІНЖУР КЕПІТАЛ"',
          mcc: 4829,
        },
      ]),
    ).toEqual([
      {
        merchantKey: "in:тов інжур кепітал",
        description: 'Від: ТОВ "ІНЖУР КЕПІТАЛ"',
        mcc: 4829,
        kind: "income",
      },
    ]);
  });

  it("невідомий MCC стає null", () => {
    expect(collect([{ ...base, mcc: 0 }])[0]?.mcc).toBeNull();
  });
});
