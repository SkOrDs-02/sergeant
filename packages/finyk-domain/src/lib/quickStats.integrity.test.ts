// Status: Active.
import { describe, expect, it } from "vitest";
import { INTERNAL_TRANSFER_ID } from "../constants.js";

import { computeFinykQuickStats } from "./quickStats.js";

describe("quickStats: todayPoints сходиться з todaySpent", () => {
  it("три витрати по 10,40 ₴", () => {
    const start = 1_000_000_000_000;
    const tx = (id: string, off: number) => ({
      id,
      amount: -1040,
      time: Math.floor((start + off * 60_000) / 1000),
    });
    const r = computeFinykQuickStats({
      transactions: [tx("a", 1), tx("b", 2), tx("c", 3)],
      todayStartMs: start,
      todayEndMs: start + 86_400_000,
      monthStartMs: start,
    });
    expect(r.todaySpent).toBe(31);
    const sum = r.todayPoints.reduce((s, p) => s + p[1], 0);
    expect(sum).toBe(r.todaySpent);
  });

  it("переносить раннє повернення на останню витрату, не опускаючи графік нижче нуля", () => {
    const start = Date.parse("2026-11-15T00:00:00+02:00");
    const at = (minute: number) => start + minute * 60_000;
    const r = computeFinykQuickStats({
      transactions: [
        { id: "b", amount: -3_000, time: at(90) / 1000 },
        { id: "transfer", amount: -10_000, time: at(30) / 1000 },
        { id: "a", amount: -2_000, time: at(60) / 1000 },
      ],
      txSplits: {
        transfer: [{ categoryId: INTERNAL_TRANSFER_ID, amount: 100 }],
      },
      txCategories: { a: "food", b: "food" },
      refundCredits: [
        { txId: "later", categoryId: "food", amountMinor: 500, timeMs: at(75) },
        {
          txId: "early",
          categoryId: "food",
          amountMinor: 1_500,
          timeMs: at(15),
        },
      ],
      todayStartMs: start,
      todayEndMs: at(1440),
      monthStartMs: Date.parse("2026-11-01T00:00:00+02:00"),
    });
    expect(r.todaySpent).toBe(30);
    expect(r.todayPoints).toEqual([
      [60, 20],
      [75, -5],
      [90, 30],
      [90, -15],
    ]);
    let cumulative = 0;
    for (const [, amount] of r.todayPoints) {
      cumulative += amount;
      expect(cumulative).toBeGreaterThanOrEqual(0);
    }
    expect(cumulative).toBe(r.todaySpent);
  });
});
