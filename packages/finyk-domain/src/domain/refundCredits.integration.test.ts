import { describe, expect, it } from "vitest";
import type { RefundCredit } from "../lib/refundNet";
import { calcLimitBudgetSpent } from "./budget";
import {
  computeCategorySpendIndex,
  getMonthlySummary,
  selectTopCategoriesFromIndex,
} from "./selectors";
import type { LimitBudget, Transaction } from "./types";

const sec = (iso: string) => Date.parse(iso) / 1000;
const purchaseNov = {
  id: "p1",
  amount: -100_000,
  mcc: 5311,
  time: sec("2026-11-10T10:00:00Z"),
  description: "Rozetka",
} as Transaction;
const credit = (iso: string, amountMinor = 50_000): RefundCredit => ({
  txId: "r1",
  timeMs: Date.parse(iso),
  amountMinor,
  categoryId: "shopping",
});
const limit: LimitBudget = {
  id: "l1",
  type: "limit",
  categoryId: "shopping",
  limit: 5000,
  period: "month",
};
const NOW_NOV = new Date("2026-11-20T12:00:00Z");
const NOW_DEC = new Date("2026-12-10T12:00:00Z");

describe("calcLimitBudgetSpent з поверненням", () => {
  it("повернення в місяці ліміту зменшує використання", () => {
    expect(calcLimitBudgetSpent(limit, [purchaseNov], { now: NOW_NOV })).toBe(
      1000,
    );
    expect(
      calcLimitBudgetSpent(limit, [purchaseNov], {
        now: NOW_NOV,
        refundCredits: [credit("2026-11-15T10:00:00Z")],
      }),
    ).toBe(500);
  });
  it("повернення більше за витрату: нуль", () => {
    expect(
      calcLimitBudgetSpent(limit, [purchaseNov], {
        now: NOW_NOV,
        refundCredits: [credit("2026-11-15T10:00:00Z", 9_999_999)],
      }),
    ).toBe(0);
  });
  it("повернення в грудні не чіпає листопад, а в грудні не бачить покупки", () => {
    const dec = credit("2026-12-05T10:00:00Z");
    expect(
      calcLimitBudgetSpent(limit, [purchaseNov], {
        now: NOW_NOV,
        refundCredits: [dec],
      }),
    ).toBe(1000);
    expect(
      calcLimitBudgetSpent(limit, [purchaseNov], {
        now: NOW_DEC,
        refundCredits: [dec],
      }),
    ).toBe(0);
  });
  it("кордон Києва: 30 листопада 23:30 UTC це вже грудень", () => {
    const edge = credit("2026-11-30T23:30:00Z");
    expect(
      calcLimitBudgetSpent(limit, [purchaseNov], {
        now: NOW_NOV,
        refundCredits: [edge],
      }),
    ).toBe(1000);
  });
});

describe("getMonthlySummary і розбивка за категоріями з поверненням", () => {
  const opts = { month: "2026-11" };
  it("витрати місяця зменшуються, дохід без повернення", () => {
    const s = getMonthlySummary([purchaseNov], {
      ...opts,
      refundCredits: [credit("2026-11-15T10:00:00Z")],
    });
    expect(s.spent).toBe(500);
    expect(s.spentMinor).toBe(50_000);
    expect(s.income).toBe(0);
  });
  it("розбивка: категорія і підсумок падають на однакову суму", () => {
    const idx = computeCategorySpendIndex([purchaseNov], {
      ...opts,
      refundCredits: [credit("2026-11-15T10:00:00Z")],
    });
    expect(idx.catSpend["shopping"]).toBe(500);
    expect(idx.totalSpent).toBe(500);
    expect(selectTopCategoriesFromIndex(idx)[0]?.spent).toBe(500);
  });
  it("повернення більше за категорію: нуль, підсумок = сума категорій", () => {
    const idx = computeCategorySpendIndex([purchaseNov], {
      ...opts,
      refundCredits: [credit("2026-11-15T10:00:00Z", 9_999_999)],
    });
    expect(idx.catSpend["shopping"]).toBe(0);
    expect(idx.totalSpent).toBe(0);
  });
});
