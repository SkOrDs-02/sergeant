// Status: Active.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isForeignAccountTx } from "../lib/foreignAccountTx";
import { manualFxToUah, readManualFx } from "./manualExpenseFx";
import { manualExpenseToTransaction } from "./transactions";

const fx = {
  currency: "USD" as const,
  amount: 12,
  uahPerUnit: 44.75,
  asOf: "2026-12-25",
};

describe("валюта ручного запису", () => {
  it("рахує гривні з копійками без похибки дробів", () => {
    expect(manualFxToUah(12, 44.75)).toBe(537);
    expect(manualFxToUah(0.1, 41.555)).toBe(4.16);
    expect(manualFxToUah(19.99, 1.8412)).toBe(36.81);
    expect(manualFxToUah(1, 1.005)).toBe(1.01);
  });

  it("збігається з цілочисельним округленням для курсу до шести знаків", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000_000 }),
        (foreignMinor, rateMillionths) => {
          const product = BigInt(foreignMinor) * BigInt(rateMillionths);
          const expectedMinor = (product + 500_000n) / 1_000_000n;
          expect(
            manualFxToUah(foreignMinor / 100, rateMillionths / 1_000_000),
          ).toBe(Number(expectedMinor) / 100);
        },
      ),
      { numRuns: 1_000 },
    );
  });

  it("операція входить в облік гривнею, а валютна сума їде поруч", () => {
    const tx = manualExpenseToTransaction({
      id: "m",
      amount: 537,
      category: "cafe",
      date: "2026-12-25T10:00:00.000Z",
      fx,
    });
    expect(tx.amount).toBe(-53_700);
    expect(isForeignAccountTx(tx)).toBe(false);
    expect(tx).toMatchObject({
      accountCurrencyCode: 840,
      accountAmount: -1200,
      amountUah: -53_700,
      fxRate: { uahPerUnit: 44.75, date: "2026-12-25" },
    });
  });

  it("свій курс не видає себе за курс НБУ, надходження має плюс", () => {
    const tx = manualExpenseToTransaction({
      id: "m",
      amount: 540,
      kind: "income",
      fx: { currency: "EUR", amount: 12, uahPerUnit: 45 },
    });
    expect(tx).toMatchObject({
      amount: 54_000,
      accountAmount: 1200,
      fxRate: null,
    });
  });

  it.each([
    null,
    "USD",
    { ...fx, currency: "UAH" },
    { ...fx, currency: 840 },
    { ...fx, currency: "toString" },
    { ...fx, amount: 0 },
    { ...fx, amount: Number.NaN },
    { ...fx, uahPerUnit: Number.POSITIVE_INFINITY },
    { ...fx, uahPerUnit: -44 },
    { ...fx, uahPerUnit: "44" },
  ])("пошкоджена валюта %# лишає запис гривневим", (broken) => {
    expect(readManualFx(broken)).toBeNull();
    const tx = manualExpenseToTransaction({
      id: "m",
      amount: 10,
      fx: broken as never,
    });
    expect(tx.amount).toBe(-1000);
    expect(tx["accountCurrencyCode"]).toBeUndefined();
  });
});
