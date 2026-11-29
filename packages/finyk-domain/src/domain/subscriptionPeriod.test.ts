import { describe, expect, it } from "vitest";

import {
  buildFinykFlowSchedule,
  getSubscriptionDueDate,
  getSubscriptionNextBillingDate,
} from "./flowSchedule.js";
import {
  detectSubscriptionPriceChange,
  getSubscriptionChargeHistory,
  getSubscriptionMonthlyEquivalent,
  getSubscriptionsTotals,
} from "./subscriptionUtils.js";

const NOW = new Date(Date.UTC(2026, 10, 29, 12)); // 29 листопада 2026, Київ
const ymd = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];

const tx = (
  id: string,
  amount: number,
  time: number,
  description: string,
  extra = {},
) => ({
  id,
  amount,
  time,
  description,
  ...extra,
});

describe("getSubscriptionChargeHistory", () => {
  const txs = [
    tx("n3", -24900, 300, "NETFLIX.COM"),
    tx("x", -5000, 250, "Silpo"),
    tx("n1", -19900, 100, "Netflix"),
    tx("n2", -19900, 200, "Netflix"),
    tx("refund", 19900, 210, "Netflix refund"),
  ];

  it("повертає списання мерчанта від старого до нового, без надходжень", () => {
    expect(
      getSubscriptionChargeHistory({ keyword: "netflix" }, txs).map(
        (t) => t.id,
      ),
    ).toEqual(["n1", "n2", "n3"]);
  });

  it("привʼязане списання без ключового слова дає лише себе; порожнє дає []", () => {
    expect(
      getSubscriptionChargeHistory({ linkedTxId: "n1" }, txs).map((t) => t.id),
    ).toEqual(["n1"]);
    expect(getSubscriptionChargeHistory({ keyword: "netflix" }, [])).toEqual(
      [],
    );
  });
});

describe("detectSubscriptionPriceChange", () => {
  const sub = { keyword: "netflix" };

  it("199 -> 249: повертає зміну з часом останнього списання", () => {
    expect(
      detectSubscriptionPriceChange(sub, [
        tx("a", -19900, 100, "Netflix"),
        tx("b", -24900, 300, "Netflix"),
      ]),
    ).toEqual({
      previousAmount: 19900,
      currentAmount: 24900,
      currencyCode: 980,
      changedAt: 300,
    });
  });

  it("зниження теж зміна; рівно 1% і менше не зміна", () => {
    expect(
      detectSubscriptionPriceChange(sub, [
        tx("a", -24900, 100, "Netflix"),
        tx("b", -19900, 300, "Netflix"),
      ])?.currentAmount,
    ).toBe(19900);
    expect(
      detectSubscriptionPriceChange(sub, [
        tx("a", -20000, 100, "Netflix"),
        tx("b", -20200, 300, "Netflix"),
      ]),
    ).toBeNull();
  });

  it("одне списання, різні чи невідомі валюти дають null", () => {
    expect(
      detectSubscriptionPriceChange(sub, [tx("a", -100, 1, "Netflix")]),
    ).toBeNull();
    expect(
      detectSubscriptionPriceChange(sub, [
        tx("a", -999, 100, "Netflix", { accountCurrencyCode: 840 }),
        tx("b", -41500, 300, "Netflix"),
      ]),
    ).toBeNull();
    expect(
      detectSubscriptionPriceChange(sub, [
        tx("a", -999, 100, "Netflix", {
          operationAmount: -41500,
          currencyCode: 980,
        }),
        tx("b", -1999, 300, "Netflix", {
          operationAmount: -80000,
          currencyCode: 980,
        }),
      ]),
    ).toBeNull();
  });
});

describe("періодичність: getSubscriptionNextBillingDate", () => {
  it("без параметра і для monthly нічого не змінилось", () => {
    expect(ymd(getSubscriptionNextBillingDate(15, NOW))).toEqual([
      2026, 12, 15,
    ]);
    expect(
      ymd(getSubscriptionNextBillingDate(15, NOW, { period: "monthly" })),
    ).toEqual([2026, 12, 15]);
  });

  it("річна: якірний місяць, наступний рік, якщо цього року вже минуло", () => {
    expect(
      ymd(
        getSubscriptionNextBillingDate(15, NOW, {
          period: "yearly",
          billingMonth: 3,
        }),
      ),
    ).toEqual([2027, 3, 15]);
    expect(
      ymd(
        getSubscriptionNextBillingDate(30, NOW, {
          period: "yearly",
          billingMonth: 11,
        }),
      ),
    ).toEqual([2026, 11, 30]);
  });

  it("квартальна: місяці якоря через 3; 31 число клемпиться в короткий місяць", () => {
    expect(
      ymd(
        getSubscriptionNextBillingDate(15, NOW, {
          period: "quarterly",
          billingMonth: 2,
        }),
      ),
    ).toEqual([2027, 2, 15]);
    expect(
      ymd(
        getSubscriptionNextBillingDate(31, NOW, {
          period: "quarterly",
          billingMonth: 11,
        }),
      ),
    ).toEqual([2026, 11, 30]);
  });

  it("квартальна/річна без billingMonth рахується як місячна", () => {
    expect(
      ymd(getSubscriptionNextBillingDate(15, NOW, { period: "yearly" })),
    ).toEqual([2026, 12, 15]);
  });
});

describe("періодичність: getSubscriptionDueDate", () => {
  it("якір береться з місяця останнього списання", () => {
    const last = Date.UTC(2026, 2, 15, 10) / 1000;
    expect(
      ymd(getSubscriptionDueDate(15, NOW, last, { period: "yearly" })),
    ).toEqual([2027, 3, 15]);
  });

  it("дострокове списання закриває річний цикл", () => {
    const now = new Date(Date.UTC(2026, 2, 10, 12));
    const last = Date.UTC(2026, 2, 8, 10) / 1000;
    expect(
      ymd(
        getSubscriptionDueDate(15, now, last, {
          period: "yearly",
          billingMonth: 3,
        }),
      ),
    ).toEqual([2027, 3, 15]);
    // без списання цикл відкритий
    expect(
      ymd(
        getSubscriptionDueDate(15, now, null, {
          period: "yearly",
          billingMonth: 3,
        }),
      ),
    ).toEqual([2026, 3, 15]);
  });

  it("місячна без cadence поводиться як раніше", () => {
    expect(ymd(getSubscriptionDueDate(15, NOW))).toEqual([2026, 12, 15]);
  });
});

describe("buildFinykFlowSchedule поважає period/billingMonth", () => {
  it("квартальна підписка з якорем лютого", () => {
    const { subscriptionFlows } = buildFinykFlowSchedule({
      subscriptions: [
        {
          id: "q",
          billingDay: 15,
          period: "quarterly",
          billingMonth: 2,
          expectedAmount: 30000,
        },
        { id: "m", billingDay: 15, expectedAmount: 10000 },
      ],
      manualDebts: [],
      transactions: [],
      nowMs: NOW.getTime(),
    });
    const q = subscriptionFlows.find((f) => f.id === "sub-q");
    const m = subscriptionFlows.find((f) => f.id === "sub-m");
    expect(q?.dueDayKey).toBe("2027-02-15");
    expect(q?.daysLeft).toBe(78);
    expect(m?.dueDayKey).toBe("2026-12-15");
  });
});

describe("місячний еквівалент і підсумки", () => {
  const txs = [
    tx("n", -24900, 300, "Netflix"),
    tx("d", -120000, 300, "Domain Reg"),
    tx("i", -30000, 300, "Insurance"),
    tx("u", -999, 300, "Usdcard", {
      operationAmount: -41500,
      currencyCode: 980,
    }),
  ];

  it("річна ділиться на 12, квартальна на 3, невідома валюта дає null", () => {
    expect(getSubscriptionMonthlyEquivalent({ keyword: "netflix" }, txs)).toBe(
      249,
    );
    expect(
      getSubscriptionMonthlyEquivalent(
        { keyword: "domain", period: "yearly" },
        txs,
      ),
    ).toBe(100);
    expect(
      getSubscriptionMonthlyEquivalent(
        { keyword: "insurance", period: "quarterly" },
        txs,
      ),
    ).toBe(100);
    expect(
      getSubscriptionMonthlyEquivalent({ keyword: "usdcard" }, txs),
    ).toBeNull();
  });

  it("getSubscriptionsTotals: гривні в суму, валютні й невідомі окремо", () => {
    const subs = [
      { id: "a", keyword: "netflix" },
      { id: "b", keyword: "domain", period: "yearly" as const },
      { id: "c", keyword: "insurance", period: "quarterly" as const },
      { id: "d", currency: "USD", expectedAmount: 1000 },
      { id: "e", keyword: "usdcard" },
      { id: "f", keyword: "nothing-here" },
    ];
    const totals = getSubscriptionsTotals(subs, txs);
    expect(totals.perMonth).toBe(449);
    expect(totals.perYear).toBe(5388);
    expect(totals.excluded.map((s) => s.id)).toEqual(["d", "e"]);
    expect(totals.noAmount.map((s) => s.id)).toEqual(["f"]);
  });

  it("валюта без списань: EUR не гривня; річна без якоря й списань місячна і просить місяць", () => {
    expect(
      getSubscriptionMonthlyEquivalent(
        { currency: "EUR", expectedAmount: 1000 },
        [],
      ),
    ).toBeNull();
    const yearlyNoAnchor = {
      id: "y",
      period: "yearly" as const,
      expectedAmount: 120_000,
    };
    expect(getSubscriptionMonthlyEquivalent(yearlyNoAnchor, [])).toBe(1200);
    const anchored = { ...yearlyNoAnchor, id: "z", billingMonth: 3 };
    expect(getSubscriptionMonthlyEquivalent(anchored, [])).toBe(100);
    const totals = getSubscriptionsTotals([yearlyNoAnchor, anchored], []);
    expect(totals.perMonth).toBe(1300);
    expect(totals.needsBillingMonth.map((s) => s.id)).toEqual(["y"]);
  });
});
