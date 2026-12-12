import { describe, expect, it } from "vitest";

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
});
