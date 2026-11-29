import { describe, expect, it } from "vitest";

import { normalizeFinykBackup } from "./backup.js";

const n = (extra: Record<string, unknown>) =>
  normalizeFinykBackup({ version: 3, ...extra });

describe("normalizeFinykBackup: вкладені значення", () => {
  it("txCategories з нерядковим значенням відхиляється", () => {
    expect(() => n({ txCategories: { t1: 42 } })).toThrow(/txCategories/);
  });
  it("txSplits з не-масивом відхиляється, сміття в частках чиститься", () => {
    expect(() => n({ txSplits: { y: "oops" } })).toThrow(/txSplits/);
    const out = n({
      txSplits: {
        a: [
          { categoryId: "food", amount: "150" },
          { categoryId: "food", amount: 100 },
        ],
      },
    });
    expect(out.txSplits).toEqual({ a: [{ categoryId: "food", amount: 100 }] });
  });
  it("budgets[].limit: нескінченне/нечислове відхиляється", () => {
    expect(() => n({ budgets: [{ id: "b", limit: "-5e400" }] })).toThrow(
      /budgets/,
    );
    expect(() => n({ budgets: [{ id: "b", limit: "abc" }] })).toThrow(
      /budgets/,
    );
    expect(n({ budgets: [{ id: "b", limit: 500 }] }).budgets).toEqual([
      { id: "b", limit: 500 },
    ]);
  });
  it("manualExpenses[].amount нечислове відхиляється", () => {
    expect(() => n({ manualExpenses: [{ id: "m", amount: "abc" }] })).toThrow(
      /manualExpenses/,
    );
    expect(
      n({ manualExpenses: [{ id: "m", amount: "12.5" }] }).manualExpenses,
    ).toEqual([{ id: "m", amount: 12.5 }]);
    expect(n({ manualExpenses: [{ id: "m" }] }).manualExpenses).toEqual([
      { id: "m" },
    ]);
  });
  it("monthlyPlan: вкладений обʼєкт відхиляється, рядки/числа проходять", () => {
    expect(() => n({ monthlyPlan: { expense: { a: 1 } } })).toThrow(
      /monthlyPlan/,
    );
    expect(
      n({ monthlyPlan: { income: "100", expense: 50, savings: "" } })
        .monthlyPlan,
    ).toEqual({ income: "100", expense: 50, savings: "" });
  });
  it("subscriptions[].billingDay поза 1..31 відхиляється", () => {
    expect(() => n({ subscriptions: [{ id: "s", billingDay: "99" }] })).toThrow(
      /subscriptions/,
    );
    expect(() => n({ subscriptions: [{ id: "s", billingDay: 0 }] })).toThrow(
      /subscriptions/,
    );
    expect(
      n({ subscriptions: [{ id: "s", billingDay: 15 }] }).subscriptions,
    ).toEqual([{ id: "s", billingDay: 15 }]);
  });
  it("cashOnHand: хибний тип чи форма кидає, а не губиться мовчки", () => {
    expect(() => n({ cashOnHand: "oops" })).toThrow(/cashOnHand/);
    expect(() => n({ cashOnHand: { initialAmount: "x" } })).toThrow(
      /cashOnHand/,
    );
    const ok = {
      initialAmount: 100,
      createdAt: 1,
      adjustments: [],
      countAsExpenseTxIds: [],
      preferForManual: false,
    };
    expect(n({ cashOnHand: ok }).cashOnHand).toEqual(ok);
  });
  it("небезпечні ключі не переживають нормалізацію", () => {
    const parsed = JSON.parse(
      '{"version":3,"txCategories":{"__proto__":"x","constructor":"y","a":"food"},"txSplits":{"__proto__":[{"categoryId":"a","amount":1}],"b":[{"categoryId":"a","amount":1}]},"txNotes":{"prototype":"n","c":"ok"}}',
    );
    const out = normalizeFinykBackup(parsed);
    expect(Object.keys(out.txCategories ?? {})).toEqual(["a"]);
    expect(Object.keys(out.txSplits ?? {})).toEqual(["b"]);
    expect(Object.keys(out.txNotes ?? {})).toEqual(["c"]);
  });
});
