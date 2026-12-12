import { describe, expect, it } from "vitest";
import { computeAssetsSummary } from "@sergeant/finyk-domain/domain/assets/aggregates";
import { isArchived, withArchived, withoutArchived } from "./debtArchive";

const settled = {
  id: "d1",
  amount: 1000,
  totalAmount: 1000,
  name: "Позика",
  linkedTxIds: ["t1"],
  txLinks: { t1: { role: "payment" as const, amount: 1000 } },
};
const open = { id: "d2", amount: 500, totalAmount: 500, name: "Кредит" };
const tx = [{ id: "t1", amount: -100000 }];

function liabilities(debts: (typeof settled | typeof open)[]) {
  return computeAssetsSummary({
    accounts: [],
    manualAssets: [],
    manualDebts: debts,
    receivables: [],
    transactions: tx,
    jars: [],
  } as never).totalLiabilities;
}

describe("debtArchive", () => {
  it("старий запис без поля активний", () => {
    expect(isArchived(open)).toBe(false);
    expect(isArchived({ archivedAt: "" })).toBe(false);
  });

  it("архівація й повернення оборотні", () => {
    const a = withArchived(open, "2026-11-29");
    expect(isArchived(a)).toBe(true);
    expect(isArchived(withoutArchived(a))).toBe(false);
    expect("archivedAt" in withoutArchived(a)).toBe(false);
  });

  it("архівний погашений борг не змінює пасиви й капітал", () => {
    const before = liabilities([settled, open]);
    const after = liabilities([withArchived(settled, "2026-11-29"), open]);
    expect(before).toBe(500);
    expect(after).toBe(before);
  });
});
