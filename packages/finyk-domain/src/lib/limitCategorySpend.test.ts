import { describe, expect, it } from "vitest";

import {
  calcLimitBudgetSpent,
  limitBudgetCategoryIds,
} from "../domain/budget.js";
import type { LimitBudget } from "../domain/types.js";
import { manualExpenseToTransaction } from "../domain/transactions.js";
import {
  calcLimitCategoryBreakdown,
  calcLimitCategorySpent,
  categoryBucketIds,
} from "./limitCategorySpend.js";

const manual = (id: string, amount: number, category: string) =>
  manualExpenseToTransaction({
    id,
    amount,
    date: "2026-10-10T09:00:00.000Z",
    description: `витрата ${id}`,
    category,
  } as never);

describe("categoryBucketIds — «Техніка» окремий кошик", () => {
  it("shopping не приймає tech, tech приймає лише себе", () => {
    expect([...categoryBucketIds("shopping")]).toEqual(["shopping"]);
    expect([...categoryBucketIds("tech")]).toEqual(["tech"]);
  });

  it("інші зведення (groceries → food, cafe → restaurant) на місці", () => {
    expect([...categoryBucketIds("food")].sort()).toEqual([
      "food",
      "groceries",
    ]);
    expect([...categoryBucketIds("restaurant")].sort()).toEqual([
      "cafe",
      "restaurant",
    ]);
  });
});

describe("ліміт «Покупки» і ручна «Техніка»", () => {
  const txs = [manual("t1", 12_000, "tech"), manual("s1", 500, "shopping")];
  const now = new Date("2026-10-15T12:00:00.000Z");

  it("новий ліміт (версія 2) не рахує техніку", () => {
    const budget = {
      id: "b",
      type: "limit",
      categoryId: "shopping",
      categoryIds: ["shopping"],
      categoryTaxonomyVersion: 2,
      limit: 5000,
    } as unknown as LimitBudget;
    expect(calcLimitBudgetSpent(budget, txs, { now })).toBe(500);
    expect(calcLimitCategorySpent(txs, "tech")).toBe(12_000);
  });

  it("чинний ліміт без версії зберігає охоплення з технікою, один раз", () => {
    const budget = {
      id: "b",
      type: "limit",
      categoryId: "shopping",
      limit: 5000,
    } as unknown as LimitBudget;
    expect(limitBudgetCategoryIds(budget)).toEqual(["shopping", "tech"]);
    expect(calcLimitBudgetSpent(budget, txs, { now })).toBe(12_500);
    const rows = calcLimitCategoryBreakdown(txs, ["shopping", "tech"]);
    expect(rows).toEqual([
      { categoryId: "shopping", spent: 500 },
      { categoryId: "tech", spent: 12_000 },
    ]);
  });

  it("одна операція не лягає у два окремі ліміти", () => {
    const shopping = calcLimitCategorySpent(txs, "shopping");
    const tech = calcLimitCategorySpent(txs, "tech");
    expect(shopping + tech).toBe(12_500);
  });
});
