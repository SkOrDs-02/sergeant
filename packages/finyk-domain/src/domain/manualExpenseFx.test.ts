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
    { ...fx, currency: "toString" },
    { ...fx, amount: 0 },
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
