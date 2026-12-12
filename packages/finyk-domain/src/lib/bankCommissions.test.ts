import { describe, expect, it } from "vitest";

import { normalizeTransaction } from "../domain/transactions.js";
import { calcBankCommissions, commissionOfTx } from "./bankCommissions.js";

const sec = (iso: string) => Date.parse(iso) / 1000;
const period = {
  startMs: Date.parse("2026-11-01T00:00:00Z"),
  endMs: Date.parse("2026-11-30T23:59:59Z"),
};

describe("normalizeTransaction зберігає комісію банку", () => {
  it("commissionRate (копійки) доходить до нормалізованої операції", () => {
    const n = normalizeTransaction({
      id: "a",
      amount: -10_000,
      time: 1_760_000_000,
      commissionRate: "250",
    });
    expect(n["commissionRate"]).toBe(250);
  });

  it("нуль, null і сміття не додають поле", () => {
    for (const bad of [0, null, "x", -5]) {
      const n = normalizeTransaction({
        id: "a",
        amount: -1,
        time: 1_760_000_000,
        commissionRate: bad,
      });
      expect("commissionRate" in n).toBe(false);
    }
  });
});

describe("calcBankCommissions", () => {
  const txs = [
    { id: "1", time: sec("2026-11-05T10:00:00Z"), commissionRate: 200 },
    { id: "2", time: sec("2026-11-20T10:00:00Z"), commissionRate: 150 },
    { id: "3", time: sec("2026-10-31T10:00:00Z"), commissionRate: 999 },
    { id: "4", time: sec("2026-11-10T10:00:00Z"), commissionRate: 0 },
    { id: "5", time: sec("2026-11-11T10:00:00Z") },
    {
      id: "6",
      time: sec("2026-11-12T10:00:00Z"),
      commissionRate: 500,
      amount: -999,
      operationAmount: -41_500,
      currencyCode: 980,
    },
  ];

  it("сума за період у копійках і гривнях; валютні й поза періодом пропускаються", () => {
    expect(calcBankCommissions(txs, period)).toEqual({
      totalMinor: 350,
      totalUah: 3.5,
      count: 2,
      skippedForeign: 0,
    });
  });

  it("межі включно, порожній вхід, null", () => {
    expect(
      calcBankCommissions(
        [{ id: "x", time: period.endMs / 1000, commissionRate: 10 }],
        period,
      ).totalMinor,
    ).toBe(10);
    expect(calcBankCommissions([], period)).toEqual({
      totalMinor: 0,
      totalUah: 0,
      count: 0,
      skippedForeign: 0,
    });
    expect(calcBankCommissions(null, period).count).toBe(0);
    expect(commissionOfTx(null)).toBe(0);
  });

  it("USD-рахунок із amountUah: комісія в центах конвертується за курсом операції, без курсу пропускається", () => {
    const t = sec("2026-11-12T10:00:00Z");
    const out = calcBankCommissions(
      [
        // 100 центів; курс 41,5 (amount -1000 ц -> -41 500 коп)
        {
          id: "f1",
          time: t,
          commissionRate: 100,
          amount: -1_000,
          accountCurrencyCode: 840,
          amountUah: -41_500,
        },
        // amount уже гривневий (= amountUah): курс невідомий, пропуск
        {
          id: "f2",
          time: t,
          commissionRate: 100,
          amount: -41_500,
          accountCurrencyCode: 840,
          amountUah: -41_500,
        },
      ],
      period,
    );
    expect(out).toEqual({
      totalMinor: 4_150,
      totalUah: 41.5,
      count: 1,
      skippedForeign: 1,
    });
  });
});
