import { describe, expect, it } from "vitest";
import { latestFxRatesFromTransactions } from "./fxRates";

describe("latestFxRatesFromTransactions", () => {
  it("бере останній за датою курс кожної валюти", () => {
    expect(
      latestFxRatesFromTransactions([
        {
          accountCurrencyCode: 840,
          fxRate: { uahPerUnit: 41, date: "2026-11-01" },
        },
        {
          accountCurrencyCode: 840,
          fxRate: { uahPerUnit: 42, date: "2026-11-20" },
        },
        {
          accountCurrencyCode: 978,
          fxRate: { uahPerUnit: 45, date: "2026-11-10" },
        },
      ]),
    ).toEqual({ 840: 42, 978: 45 });
  });
  it("пропускає нульові, відʼємні й неповні курси", () => {
    expect(
      latestFxRatesFromTransactions([
        {
          accountCurrencyCode: 840,
          fxRate: { uahPerUnit: 0, date: "2026-11-20" },
        },
        {
          accountCurrencyCode: 840,
          fxRate: { uahPerUnit: -3, date: "2026-11-20" },
        },
        { accountCurrencyCode: 840, fxRate: { uahPerUnit: 41 } },
        { fxRate: { uahPerUnit: 41, date: "2026-11-20" } },
        null,
      ]),
    ).toEqual({});
    expect(latestFxRatesFromTransactions(undefined)).toEqual({});
  });
});
