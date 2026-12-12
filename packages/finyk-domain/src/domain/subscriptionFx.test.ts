import { describe, expect, it } from "vitest";
import {
  getSubscriptionChargeUahMinor,
  getSubscriptionMonthlyEquivalent,
  getSubscriptionsTotals,
  usableFxRate,
  type Subscription,
} from "./subscriptionUtils";
import {
  buildFinykFlowSchedule,
  flowUahMinor,
  selectPlannedOutflows,
  summarizeFlowsUahMinor,
} from "./flowSchedule";

const usdSub: Subscription = {
  currency: "USD",
  expectedAmount: 999, // 9.99 $
  billingDay: 15,
};
const NOW = Date.UTC(2026, 10, 10, 12); // 10 листопада 2026

describe("usableFxRate", () => {
  it("нуль, відʼємний, NaN, Infinity і відсутній - немає курсу", () => {
    expect(usableFxRate({ 840: 0 }, 840)).toBeNull();
    expect(usableFxRate({ 840: -1 }, 840)).toBeNull();
    expect(usableFxRate({ 840: Number.NaN }, 840)).toBeNull();
    expect(usableFxRate({ 840: Infinity }, 840)).toBeNull();
    expect(usableFxRate({}, 840)).toBeNull();
    expect(usableFxRate(undefined, 840)).toBeNull();
    expect(usableFxRate({ 840: 41.5 }, 840)).toBe(41.5);
  });
});

describe("валютна підписка в гривні", () => {
  it("9.99 $ за курсом 41.5: копійки округлені один раз", () => {
    // 999 цент * 41.5 = 41458.5 -> 41459 коп
    expect(getSubscriptionChargeUahMinor(usdSub, [], { 840: 41.5 })).toBe(
      41459,
    );
  });
  it("без курсу і з нульовим курсом: null", () => {
    expect(getSubscriptionChargeUahMinor(usdSub, [], {})).toBeNull();
    expect(getSubscriptionChargeUahMinor(usdSub, [], { 840: 0 })).toBeNull();
  });
  it("гривнева підписка не потребує курсу", () => {
    expect(
      getSubscriptionChargeUahMinor({ expectedAmount: 19900 }, [], {}),
    ).toBe(19900);
  });
  it("невідома валюта поза розрахунком навіть із курсами", () => {
    expect(
      getSubscriptionChargeUahMinor(
        { currency: "PLN", expectedAmount: 1000 },
        [],
        { 840: 41 },
      ),
    ).toBeNull();
  });
  it("річна: місячний еквівалент ділить гривневу суму на 12", () => {
    const yearly: Subscription = {
      ...usdSub,
      expectedAmount: 12000, // 120 $
      period: "yearly",
      billingMonth: 3,
    };
    // 12000 * 40 = 480000 коп = 4800 грн; / 12 = 400
    expect(getSubscriptionMonthlyEquivalent(yearly, [], { 840: 40 })).toBe(400);
    expect(getSubscriptionMonthlyEquivalent(yearly, [], {})).toBeNull();
  });
  it("підсумок: з курсом валютна входить, без курсу лишається в excluded", () => {
    const uah: Subscription = { expectedAmount: 10000 };
    const withRate = getSubscriptionsTotals([uah, usdSub], [], { 840: 40 });
    expect(withRate.perMonth).toBe(100 + 399.6);
    expect(withRate.excluded).toEqual([]);
    const noRate = getSubscriptionsTotals([uah, usdSub], [], {});
    expect(noRate.perMonth).toBe(100);
    expect(noRate.excluded).toEqual([usdSub]);
    expect(getSubscriptionsTotals([uah, usdSub], []).excluded).toEqual([
      usdSub,
    ]);
  });
});

describe("розклад і сума для «Можна сьогодні»", () => {
  const schedule = (fxRates?: Record<number, number>) =>
    buildFinykFlowSchedule({
      subscriptions: [{ id: "s1", name: "App", ...usdSub }],
      manualDebts: [],
      transactions: [],
      nowMs: NOW,
      fxRates,
    });
  it("з курсом: потік має гривневу суму й входить у підсумок", () => {
    const planned = selectPlannedOutflows(schedule({ 840: 41.5 }));
    const sum = summarizeFlowsUahMinor(planned);
    expect(sum.totalMinor).toBe(41459);
    expect(sum.unconverted).toEqual([]);
  });
  it("без курсу: поза сумою, але видно в unconverted", () => {
    const planned = selectPlannedOutflows(schedule());
    const sum = summarizeFlowsUahMinor(planned);
    expect(sum.totalMinor).toBe(0);
    expect(sum.unconverted).toHaveLength(1);
    expect(sum.unconverted[0]?.id).toBe("sub-s1");
  });
  it("нульовий курс те саме, що без курсу", () => {
    const sum = summarizeFlowsUahMinor(
      selectPlannedOutflows(schedule({ 840: 0 })),
    );
    expect(sum.totalMinor).toBe(0);
    expect(sum.unconverted).toHaveLength(1);
  });
  it("річна валютна підписка: у норму лише в місяць списання", () => {
    const yearlySub = {
      id: "y1",
      name: "Y",
      currency: "USD",
      expectedAmount: 12000,
      billingDay: 15,
      period: "yearly" as const,
      billingMonth: 11,
    };
    const inMonth = summarizeFlowsUahMinor(
      selectPlannedOutflows(
        buildFinykFlowSchedule({
          subscriptions: [yearlySub],
          manualDebts: [],
          transactions: [],
          nowMs: NOW,
          fxRates: { 840: 40 },
        }),
      ).filter((f) => f.dueDate.getMonth() === 10),
    );
    expect(inMonth.totalMinor).toBe(480000);
    const otherMonth = selectPlannedOutflows(
      buildFinykFlowSchedule({
        subscriptions: [{ ...yearlySub, billingMonth: 3 }],
        manualDebts: [],
        transactions: [],
        nowMs: NOW,
        fxRates: { 840: 40 },
      }),
    ).filter((f) => f.dueDate.getMonth() === 10);
    expect(otherMonth).toEqual([]);
  });
  it("flowUahMinor: потік без поля - гривневий amount, валютний - 0", () => {
    expect(flowUahMinor({ amount: 12.5, currency: "₴" })).toBe(1250);
    expect(flowUahMinor({ amount: 9.99, currency: "$" })).toBe(0);
  });
});
