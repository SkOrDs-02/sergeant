import { describe, expect, it } from "vitest";
import {
  applyRefundCreditsToUahBuckets,
  collectRefundCredits,
  encodeRefundCategory,
  filterRefundCreditsByWindow,
  parseRefundCategory,
  parseRefundPreviousCategory,
  stripRefundMarker,
  resolveRefundCategoryId,
  type RefundCredit,
} from "./refundCredits";
import { netOfRefund } from "./refundNet";
import {
  calcFinykPeriodAggregate,
  calcFinykSpendingByDate,
  calcFinykSpendingTotal,
} from "./spending";
import { calcCategorySpent } from "./transactions";
import {
  calcLimitCategoryBreakdown,
  calcLimitCategorySpent,
} from "./limitCategorySpend";

const sec = (iso: string) => Date.parse(iso) / 1000;
const JAN = sec("2026-11-10T10:00:00Z");
const DEC = sec("2026-12-05T10:00:00Z");

const shop = {
  id: "p1",
  amount: -100_000,
  mcc: 5311,
  time: JAN,
  description: "Rozetka",
};
const refundTx = {
  id: "r1",
  amount: 50_000,
  time: JAN + 86_400,
  description: "Rozetka",
};

function credit(over: Partial<RefundCredit> = {}): RefundCredit {
  return {
    txId: "r1",
    timeMs: (JAN + 86_400) * 1000,
    amountMinor: 50_000,
    categoryId: "shopping",
    ...over,
  };
}

describe("refund marker", () => {
  it("кодує й розбирає", () => {
    expect(parseRefundCategory(encodeRefundCategory("shopping"))).toBe(
      "shopping",
    );
    expect(parseRefundCategory("shopping")).toBeNull();
    expect(parseRefundCategory("refund:")).toBeNull();
    expect(parseRefundCategory(undefined)).toBeNull();
  });
});

describe("collectRefundCredits", () => {
  const base = {
    transactions: [shop, refundTx],
    txCategories: { r1: "refund:shopping" },
    excludedStatTxIds: ["r1"],
  };
  it("потрібні і маркер, і явне виключення", () => {
    expect(collectRefundCredits(base)).toHaveLength(1);
    // «Повернути у статистику»: виключення знято, кредиту немає
    expect(collectRefundCredits({ ...base, excludedStatTxIds: [] })).toEqual(
      [],
    );
    expect(collectRefundCredits({ ...base, txCategories: {} })).toEqual([]);
  });
  it("приховане, витрата і нульова сума не дають кредиту", () => {
    expect(collectRefundCredits({ ...base, hiddenTxIds: ["r1"] })).toEqual([]);
    expect(
      collectRefundCredits({
        ...base,
        transactions: [{ ...refundTx, amount: -500 }],
      }),
    ).toEqual([]);
    expect(
      collectRefundCredits({
        ...base,
        transactions: [{ ...refundTx, amount: 0 }],
      }),
    ).toEqual([]);
  });
  it("не-гривнева операція поза кредитом", () => {
    expect(
      collectRefundCredits({
        ...base,
        transactions: [
          {
            ...refundTx,
            amount: 1000,
            operationAmount: 1000,
            currencyCode: 840,
          },
        ],
      }),
    ).toEqual([]);
  });
  it("кредит у копійках", () => {
    expect(collectRefundCredits(base)[0]).toMatchObject({
      txId: "r1",
      amountMinor: 50_000,
      categoryId: "shopping",
    });
  });
});

describe("netOfRefund", () => {
  it("не йде нижче нуля, повертає реально знято", () => {
    expect(netOfRefund(10_000, 50_000)).toEqual({
      spentMinor: 0,
      appliedMinor: 10_000,
    });
    expect(netOfRefund(100_000, 50_000)).toEqual({
      spentMinor: 50_000,
      appliedMinor: 50_000,
    });
    expect(netOfRefund(0, 50_000)).toEqual({ spentMinor: 0, appliedMinor: 0 });
  });
});

describe("resolveRefundCategoryId", () => {
  it("категорія оригіналу (MCC)", () => {
    expect(
      resolveRefundCategoryId({ original: shop, refund: refundTx }).length,
    ).toBeGreaterThan(0);
  });
  it("ручний override оригіналу сильніший за MCC", () => {
    expect(
      resolveRefundCategoryId({
        original: shop,
        refund: refundTx,
        txCategories: { p1: "food" },
      }),
    ).toBe("food");
  });
  it("оригінал зі сплітом: найбільша частка", () => {
    expect(
      resolveRefundCategoryId({
        original: shop,
        refund: refundTx,
        txSplits: {
          p1: [
            { categoryId: "food", amount: 300 },
            { categoryId: "health", amount: 700 },
          ],
        },
      }),
    ).toBe("health");
  });
  it("без оригіналу й без категорії - other", () => {
    expect(
      resolveRefundCategoryId({
        refund: { id: "r9", description: "Невідомо", time: JAN },
      }),
    ).toBe("other");
  });
});

describe("applyRefundCreditsToUahBuckets", () => {
  it("кредит більший за кошик: нуль, знято лише наявне", () => {
    const r = applyRefundCreditsToUahBuckets({ shopping: 200 }, [
      credit({ amountMinor: 50_000 }),
    ]);
    expect(r.buckets["shopping"]).toBe(0);
    expect(r.appliedMinor).toBe(20_000);
  });
  it("кредит категорії без кошика нічого не знімає", () => {
    const r = applyRefundCreditsToUahBuckets({ food: 100 }, [credit()]);
    expect(r).toEqual({
      buckets: { food: 100 },
      appliedMinor: 0,
      appliedMinorByKey: {},
    });
  });
  it("без float-дрейфу: 0.1 + 0.2 грн у копійках", () => {
    const r = applyRefundCreditsToUahBuckets({ shopping: 0.3 }, [
      credit({ amountMinor: 10 }),
      credit({ amountMinor: 10, txId: "r2" }),
    ]);
    expect(r.buckets["shopping"]).toBe(0.1);
  });
});

describe("filterRefundCreditsByWindow", () => {
  it("місяць повернення, а не покупки", () => {
    const decRefund = credit({ timeMs: DEC * 1000 });
    const nov = filterRefundCreditsByWindow(
      [decRefund],
      Date.parse("2026-11-01T00:00:00Z"),
      Date.parse("2026-12-01T00:00:00Z"),
    );
    expect(nov).toEqual([]);
    expect(
      filterRefundCreditsByWindow(
        [decRefund],
        Date.parse("2026-12-01T00:00:00Z"),
        Date.parse("2027-01-01T00:00:00Z"),
      ),
    ).toHaveLength(1);
  });
});

describe("calcFinykPeriodAggregate з поверненням", () => {
  const start = Date.parse("2026-11-01T00:00:00Z");
  const end = Date.parse("2026-12-01T00:00:00Z");
  const opts = {
    start,
    end,
    excludedTxIds: new Set(["r1"]),
    categoryKey: () => "shopping",
  };
  it("зменшує категорію і «усього», дохід без повернення", () => {
    const a = calcFinykPeriodAggregate([shop, refundTx], {
      ...opts,
      refundCredits: [credit()],
    });
    expect(a.totalSpent).toBe(500);
    expect(a.byCategory["shopping"]).toBe(500);
    expect(a.totalIncome).toBe(0);
  });
  it("повернення більше за витрату: нуль, не мінус; усього = сума категорій", () => {
    const a = calcFinykPeriodAggregate([shop, refundTx], {
      ...opts,
      refundCredits: [credit({ amountMinor: 900_000 })],
    });
    expect(a.byCategory["shopping"]).toBe(0);
    expect(a.totalSpent).toBe(0);
  });
  it("повернення в інший місяць не чіпає місяць покупки", () => {
    const a = calcFinykPeriodAggregate([shop], {
      ...opts,
      refundCredits: [credit({ timeMs: DEC * 1000 })],
    });
    expect(a.totalSpent).toBe(1000);
  });
  it("у місяці повернення без витрат нічого не мінусується", () => {
    const a = calcFinykPeriodAggregate([], {
      start: Date.parse("2026-12-01T00:00:00Z"),
      end: Date.parse("2027-01-01T00:00:00Z"),
      refundCredits: [credit({ timeMs: DEC * 1000 })],
    });
    expect(a.totalSpent).toBe(0);
    expect(a.byCategory).toEqual({});
  });
  it("повернення без категорії іде в other разом з витратами other", () => {
    const noCat = { id: "p2", amount: -20_000, time: JAN, description: "xyz" };
    const a = calcFinykPeriodAggregate([noCat], {
      start,
      end,
      categoryKey: () => "other",
      refundCredits: [credit({ categoryId: "other", amountMinor: 5_000 })],
    });
    expect(a.byCategory["other"]).toBe(150);
    expect(a.totalSpent).toBe(150);
  });
});

describe("calcFinykSpendingTotal / ByDate з поверненням", () => {
  it("total зменшується, не нижче нуля", () => {
    expect(calcFinykSpendingTotal([shop], { refundCredits: [credit()] })).toBe(
      500,
    );
    expect(
      calcFinykSpendingTotal([shop], {
        refundCredits: [credit({ amountMinor: 9_999_999 })],
      }),
    ).toBe(0);
  });
  it("вікно відрізає кредит чужого місяця", () => {
    expect(
      calcFinykSpendingTotal([shop], {
        refundCredits: [credit({ timeMs: DEC * 1000 })],
        refundWindow: {
          start: Date.parse("2026-11-01T00:00:00Z"),
          end: Date.parse("2026-12-01T00:00:00Z"),
        },
      }),
    ).toBe(1000);
  });
  it("за днями: знімає день повернення", () => {
    const key = (d: Date) => d.toISOString().slice(0, 10);
    const r = calcFinykSpendingByDate([shop], {
      dateSet: new Set(["2026-11-10", "2026-11-11"]),
      localDateKeyFn: key,
      refundCredits: [credit({ timeMs: Date.parse("2026-11-10T12:00:00Z") })],
    });
    expect(r.daily["2026-11-10"]).toBe(500);
    expect(r.total).toBe(500);
  });
});

describe("ліміти й категорії з поверненням", () => {
  it("calcLimitCategorySpent / Breakdown", () => {
    expect(calcLimitCategorySpent([shop], "shopping")).toBe(1000);
    expect(
      calcLimitCategorySpent([shop], "shopping", {}, {}, [], [credit()]),
    ).toBe(500);
    expect(
      calcLimitCategoryBreakdown(
        [shop],
        ["shopping"],
        {},
        {},
        [],
        [credit({ amountMinor: 9_999_999 })],
      ),
    ).toEqual([{ categoryId: "shopping", spent: 0 }]);
  });
  it("calcCategorySpent", () => {
    expect(calcCategorySpent([shop], "shopping")).toBe(1000);
    expect(calcCategorySpent([shop], "shopping", {}, {}, [], [credit()])).toBe(
      500,
    );
    expect(calcCategorySpent([shop], "food", {}, {}, [], [credit()])).toBe(0);
  });
});

describe("маркер повернення з попередньою категорією", () => {
  it("encode/parse: хвіст |prev: не ламає id категорії", () => {
    const m = encodeRefundCategory("shopping", "salary");
    expect(m).toBe("refund:shopping|prev:salary");
    expect(parseRefundCategory(m)).toBe("shopping");
    expect(parseRefundPreviousCategory(m)).toBe("salary");
  });
  it("без попередньої категорії маркер як раніше", () => {
    expect(encodeRefundCategory("food")).toBe("refund:food");
    expect(parseRefundPreviousCategory("refund:food")).toBeNull();
  });
  it("stripRefundMarker: маркер ніколи не виходить назовні як категорія", () => {
    expect(stripRefundMarker("refund:shopping")).toBe("");
    expect(stripRefundMarker("refund:shopping|prev:salary")).toBe("salary");
    expect(stripRefundMarker("food")).toBe("food");
    expect(stripRefundMarker(undefined)).toBe("");
  });
});
