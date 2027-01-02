// Status: Active.
import { describe, expect, it } from "vitest";
import { INTERNAL_TRANSFER_ID } from "../constants";
import {
  applyRefundCreditsToUahBuckets,
  collectRefundCredits,
  encodeRefundCategory,
  filterRefundCreditsByWindow,
  parseRefundCategory,
  parseRefundPreviousCategory,
  stripRefundMarker,
  resolveRefundCategoryId,
  sumRefundCreditsByKey,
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
  it("не читає звичайну категорію як маркер з попереднім значенням", () => {
    expect(parseRefundPreviousCategory("salary|prev:cashback")).toBeNull();
  });
  it("кодує й розбирає", () => {
    expect(parseRefundCategory(encodeRefundCategory("shopping"))).toBe(
      "shopping",
    );
    expect(parseRefundCategory("shopping")).toBeNull();
    expect(parseRefundCategory("refund:")).toBeNull();
    expect(parseRefundCategory(undefined)).toBeNull();
  });
});

it("групує кредити за їхніми категоріями без зовнішнього резолвера", () => {
  expect([
    ...sumRefundCreditsByKey([
      credit({ amountMinor: 12_345 }),
      credit({ amountMinor: 6_789 }),
      credit({ amountMinor: 100, categoryId: "food" }),
    ]),
  ]).toEqual([
    ["shopping", 19_134],
    ["food", 100],
  ]);
});

it("пропускає повернення без ідентифікатора чи коректного часу", () => {
  expect(
    collectRefundCredits({
      transactions: [
        null,
        { ...refundTx, id: "" },
        { ...refundTx, id: "invalid-date", time: "unknown" },
        { ...refundTx, id: "no-date", time: 0 },
        { ...refundTx, time: String(refundTx.time) },
      ],
      txCategories: {
        "": "refund:shopping",
        "invalid-date": "refund:shopping",
        "no-date": "refund:shopping",
        r1: "refund:shopping",
      },
      excludedStatTxIds: ["", "invalid-date", "no-date", "r1"],
    }),
  ).toEqual([credit()]);
});

it("не віднімає повернення від кошика внутрішніх переказів", () => {
  expect(
    resolveRefundCategoryId({
      original: shop,
      refund: refundTx,
      txCategories: { p1: INTERNAL_TRANSFER_ID },
    }),
  ).toBe("other");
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

describe("повернення після часткової синхронізації", () => {
  it("повторне підтвердження зберігає явну категорію, яку можна повернути", () => {
    const marked = encodeRefundCategory("shopping", "salary");
    const repeated = encodeRefundCategory("shopping", marked);
    expect(repeated).toBe(marked);
    expect(parseRefundPreviousCategory(repeated)).toBe("salary");

    const corrected = encodeRefundCategory("food", repeated);
    expect(parseRefundCategory(corrected)).toBe("food");
    expect(stripRefundMarker(corrected)).toBe("salary");
  });

  it("старий маркер без попередньої категорії не стає категорією після повтору", () => {
    const repeated = encodeRefundCategory("food", "refund:shopping");
    expect(repeated).toBe("refund:food");
    expect(stripRefundMarker(repeated)).toBe("");
  });

  it("незалежні частини підтвердження дають кредит тільки після злиття", () => {
    const markerState = {
      transactions: [refundTx],
      txCategories: { r1: encodeRefundCategory("shopping", "salary") },
    };
    const excludedState = {
      transactions: [refundTx],
      excludedStatTxIds: ["r1"],
    };

    expect(collectRefundCredits(markerState)).toEqual([]);
    expect(collectRefundCredits(excludedState)).toEqual([]);
    expect(collectRefundCredits({ ...markerState, ...excludedState })).toEqual([
      credit(),
    ]);
  });

  it("враховує межі київського місяця для старого часу в мілісекундах", () => {
    const start = Date.parse("2026-11-30T22:00:00Z");
    const end = Date.parse("2026-12-31T22:00:00Z");
    const rows = [
      { ...refundTx, id: "before", time: String(start - 1) },
      { ...refundTx, id: "start", time: String(start) },
      { ...refundTx, id: "last", time: String(end - 1) },
      { ...refundTx, id: "next", time: String(end) },
    ];
    const credits = collectRefundCredits({
      transactions: rows,
      txCategories: Object.fromEntries(
        rows.map(({ id }) => [id, "refund:shopping"]),
      ),
      excludedStatTxIds: rows.map(({ id }) => id),
    });

    expect(
      filterRefundCreditsByWindow(credits, start, end).map(({ txId }) => txId),
    ).toEqual(["start", "last"]);
    expect(filterRefundCreditsByWindow(undefined, start)).toEqual([]);
    expect(
      collectRefundCredits({
        transactions: null,
        txCategories: { r1: "refund:shopping" },
        excludedStatTxIds: ["r1"],
      }),
    ).toEqual([]);
  });
});
