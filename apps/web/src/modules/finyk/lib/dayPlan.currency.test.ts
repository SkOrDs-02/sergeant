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
