import { describe, expect, it } from "vitest";

import {
  normalizeFinykBackup,
  normalizeFinykBackupWithReport,
} from "./backup.js";

const n = (extra: Record<string, unknown>) =>
  normalizeFinykBackup({ version: 3, ...extra });

const rep = (extra: Record<string, unknown>) =>
  normalizeFinykBackupWithReport({ version: 3, ...extra });

describe("normalizeFinykBackup: вкладені значення (поблажливо)", () => {
  it("txCategories: нерядкове значення відкидає ключ", () => {
    const { backup, report } = rep({ txCategories: { t1: null, t2: "food" } });
    expect(backup.txCategories).toEqual({ t2: "food" });
    expect(report.dropped["txCategories"]).toBe(1);
  });
  it("txSplits: не-масив відкидає ключ, сміття в частках чиститься", () => {
    const o = rep({ txSplits: { y: { a: 1 }, z: "oops" } });
    expect(o.backup.txSplits).toEqual({});
    expect(o.report.dropped["txSplits"]).toBe(2);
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
  it("budgets[].limit: сміття -> 0 (ліміт) або поле прибрано (ціль)", () => {
    const { backup, report } = rep({
      budgets: [
        { id: "a", limit: null },
        { id: "b", limit: "abc" },
        { id: "c", limit: -5 },
        { id: "d", limit: "-5e400" },
        { id: "g", type: "goal", limit: null, targetAmount: 10 },
        { id: "e", limit: "250" },
      ],
    });
    expect(backup.budgets).toEqual([
      { id: "a", limit: 0 },
      { id: "b", limit: 0 },
      { id: "c", limit: 0 },
      { id: "d", limit: 0 },
      { id: "g", type: "goal", targetAmount: 10 },
      { id: "e", limit: 250 },
    ]);
    expect(report.fixed["budgets"]).toBe(5);
    expect(n({ budgets: [{ id: "b", limit: 500 }] }).budgets).toEqual([
      { id: "b", limit: 500 },
    ]);
  });
  it("manualExpenses[].amount: кома -> число, нечитане -> запис відкинуто", () => {
    const { backup, report } = rep({
      manualExpenses: [
        { id: "a", amount: "150,50" },
        { id: "b", amount: null },
        { id: "c", amount: "abc" },
        { id: "d", amount: "12.5" },
        { id: "e" },
      ],
    });
    expect(backup.manualExpenses).toEqual([
      { id: "a", amount: 150.5 },
      { id: "d", amount: 12.5 },
      { id: "e" },
    ]);
    expect(report.dropped["manualExpenses"]).toBe(2);
  });
  it("monthlyPlan: null/обʼєкт -> порожній рядок для будь-якого ключа", () => {
    const { backup, report } = rep({
      monthlyPlan: { income: null, expense: { a: 1 }, extra: null, savings: 7 },
    });
    expect(backup.monthlyPlan).toEqual({
      income: "",
      expense: "",
      extra: "",
      savings: 7,
    });
    expect(report.fixed["monthlyPlan"]).toBe(3);
    expect(
      n({ monthlyPlan: { income: "100", expense: 50, savings: "" } })
        .monthlyPlan,
    ).toEqual({ income: "100", expense: 50, savings: "" });
  });
  it("subscriptions[].billingDay: нормалізація, поле прибирається, підписка лишається", () => {
    const { backup, report } = rep({
      subscriptions: [
        { id: "a", billingDay: "" },
        { id: "b", billingDay: 0 },
        { id: "c", billingDay: 1.5 },
        { id: "d", billingDay: "15" },
        { id: "e", billingDay: 99 },
        { id: "f", billingDay: 15 },
      ],
    });
    expect(backup.subscriptions).toEqual([
      { id: "a" },
      { id: "b" },
      { id: "c", billingDay: 1 },
      { id: "d", billingDay: 15 },
      { id: "e" },
      { id: "f", billingDay: 15 },
    ]);
    expect(report.fixed["subscriptions"]).toBe(3);
  });
  it("cashOnHand: форма верхнього рівня кидає, невалідний вміст відкидається", () => {
    expect(() => n({ cashOnHand: "oops" })).toThrow(/cashOnHand/);
    for (const bad of [{}, { initialAmount: "x" }]) {
      const { backup, report } = rep({ cashOnHand: bad, hiddenTxIds: ["t"] });
      expect(backup.cashOnHand).toBeUndefined();
      expect(backup.hiddenTxIds).toEqual(["t"]);
      expect(report.dropped["cashOnHand"]).toBe(1);
    }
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
