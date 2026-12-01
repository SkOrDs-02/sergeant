import { describe, expect, it } from "vitest";

import {
  dedupeAndSortTransactions,
  manualExpenseToTransaction,
  normalizeTransaction,
} from "./transactions.js";

describe("час / дата / id", () => {
  it("числовий рядок часу читається як число", () => {
    expect(normalizeTransaction({ id: "a", time: "1763000000" }).time).toBe(
      1763000000,
    );
    expect(normalizeTransaction({ id: "a", time: "1763000000000" }).time).toBe(
      1763000000,
    );
  });
  it("DD.MM.YYYY це день.місяць", () => {
    const t = manualExpenseToTransaction({ id: "1", date: "10.11.2026" });
    expect(new Date(t.time * 1000).toISOString().slice(0, 10)).toBe(
      "2026-11-10",
    );
  });
  it("нечитана дата стабільна між викликами і не «сьогодні»", () => {
    const a = manualExpenseToTransaction({ id: "1", date: "щось" });
    const b = manualExpenseToTransaction({ id: "1", date: "щось" });
    expect(a.time).toBe(b.time);
    expect(a.time).toBe(0);
    expect(normalizeTransaction({ id: "x", time: "garbage" }).time).toBe(0);
  });
  it("id 0 валідний і дедуплікується", () => {
    const r = dedupeAndSortTransactions([
      { id: 0, time: 1, amount: 1 },
      { id: 0, time: 1, amount: 2 },
    ]);
    expect(r).toHaveLength(1);
    expect(r[0]!.id).toBe("0");
    expect(r[0]!.amount).toBe(2);
  });
});
