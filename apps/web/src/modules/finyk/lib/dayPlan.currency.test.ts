// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CURRENCY } from "@sergeant/finyk-domain/constants";
import { getFinykDayPlan } from "./dayPlan";

const nowMs = new Date("2026-11-10T09:00:00+02:00").getTime();

function plan(subscriptions: unknown[], transactions: unknown[]) {
  return getFinykDayPlan({
    transactions: [],
    scheduleTransactions: transactions as never,
    subscriptions: subscriptions as never,
    manualDebts: [],
    receivables: [],
    planExpense: 30000,
    nowMs,
  });
}

describe("getFinykDayPlan: валюта підписок", () => {
  const sub = { id: "s", name: "X", keyword: "x", billingDay: 20 };
  const time = Math.floor(
    new Date("2026-10-20T12:00:00+03:00").getTime() / 1000,
  );

  it("гривневе списання віднімається від денної норми", () => {
    const withUah = plan(
      [sub],
      [
        {
          id: "t",
          amount: -300000,
          description: "x",
          currencyCode: CURRENCY.UAH,
          time,
        },
      ],
    );
    const none = plan([], []);
    expect(withUah.dayPlan).not.toBeNull();
    expect(withUah.dayPlan as number).toBeLessThan(none.dayPlan as number);
  });

  it("списання з невідомою валютою картки не віднімається як гривні", () => {
    const unknown = plan(
      [sub],
      [
        {
          id: "t",
          amount: -300000,
          operationAmount: -900000,
          description: "x",
          currencyCode: CURRENCY.UAH,
          time,
        },
      ],
    );
    expect(unknown.dayPlan).toBe(plan([], []).dayPlan);
  });
});

describe("getFinykDayPlan: валютна підписка за курсом (OD-29-5)", () => {
  // 9,99 $ на 20-те: без списання, лише очікувана сума в доларах.
  const usdSub = {
    id: "u",
    name: "App",
    billingDay: 20,
    currency: "USD",
    expectedAmount: 999,
  };
  const run = (fxRates?: Record<number, number>) =>
    getFinykDayPlan({
      transactions: [],
      scheduleTransactions: [],
      subscriptions: [usdSub] as never,
      manualDebts: [],
      receivables: [],
      planExpense: 30000,
      nowMs,
      ...(fxRates ? { fxRates } : {}),
    });
  const baseline = getFinykDayPlan({
    transactions: [],
    subscriptions: [],
    manualDebts: [],
    receivables: [],
    planExpense: 30000,
    nowMs,
  });

  it("без курсу підписка поза нормою, і результат про це каже", () => {
    const r = run();
    expect(r.dayPlan).toBe(baseline.dayPlan);
    expect(r.unconvertedSubscriptions).toBe(1);
  });

  it("нульовий курс те саме, що без курсу", () => {
    expect(run({ [CURRENCY.USD]: 0 }).unconvertedSubscriptions).toBe(1);
  });

  it("з курсом віднімається гривневий еквівалент, без примітки", () => {
    const r = run({ [CURRENCY.USD]: 40 });
    expect(r.unconvertedSubscriptions).toBe(0);
    // 999 цент * 40 = 39 960 коп = 399,60 грн, розкладених на решту днів.
    const diff = (baseline.dayPlan as number) - (r.dayPlan as number);
    expect(diff).toBeCloseTo(399.6 / r.remainingDays, 6);
  });
});

describe("getFinykDayPlan: підтверджені повернення (OD-29-4)", () => {
  const day = (d: string) =>
    Math.floor(new Date(`${d}T12:00:00+02:00`).getTime() / 1000);
  const purchases = [
    { id: "p1", amount: -100_000, time: day("2026-11-05"), mcc: 5311 },
    { id: "p2", amount: -20_000, time: day("2026-11-10"), mcc: 5311 },
  ];
  const credit = (iso: string, amountMinor: number) => ({
    txId: "r",
    timeMs: new Date(iso).getTime(),
    amountMinor,
    categoryId: "shopping",
  });
  const run = (credits: ReturnType<typeof credit>[]) =>
    getFinykDayPlan({
      transactions: purchases as never,
      subscriptions: [],
      manualDebts: [],
      receivables: [],
      planExpense: 30000,
      nowMs,
      refundCredits: credits,
    });

  it("повернення раніше за сьогодні піднімає норму; сьогоднішнє лише факт дня", () => {
    const none = run([]);
    const before = run([credit("2026-11-07T12:00:00+02:00", 50_000)]);
    expect(before.dayPlan as number).toBeGreaterThan(none.dayPlan as number);
    expect(before.todaySpent).toBe(none.todaySpent);
    const today = run([credit("2026-11-10T08:00:00+02:00", 5_000)]);
    // Норма на початок дня не рухається, сьогоднішній факт зменшується.
    expect(today.dayPlan).toBe(none.dayPlan);
    expect(today.todaySpent).toBe(150);
  });

  it("повернення в іншому місяці не чіпає поточний", () => {
    expect(run([credit("2026-10-07T12:00:00+03:00", 50_000)])).toEqual(run([]));
  });
});
