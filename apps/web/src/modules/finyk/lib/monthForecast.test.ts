import { describe, expect, it } from "vitest";
import { areFundsKnown, forecastMonthSpend } from "./monthForecast";

const month = {
  spent: 10_556,
  daysPassed: 26,
  daysInMonth: 31,
  plannedOut: 0,
  expectedIn: 0,
  funds: 3_000,
  fundsKnown: true,
};

describe("forecastMonthSpend", () => {
  it("гроші, що лишились, не роблять прогноз меншим за витрачене", () => {
    const r = forecastMonthSpend({ ...month, funds: 1_000 });
    expect(r.projectedSpend).toBe(11_556);
    expect(r.capped).toBe(true);
  });

  it("стеля не спрацьовує, коли грошей вистачає на решту місяця", () => {
    const r = forecastMonthSpend(month);
    expect(r.projectedSpend).toBeCloseTo((10_556 / 26) * 31, 5);
    expect(r.capped).toBe(false);
  });

  it("порожній рахунок: прогноз дорівнює факту, а не нулю", () => {
    expect(forecastMonthSpend({ ...month, funds: 0 }).projectedSpend).toBe(
      10_556,
    );
  });

  it("очікуване надходження піднімає стелю, плановий платіж іде в майбутнє", () => {
    const r = forecastMonthSpend({
      ...month,
      funds: 0,
      expectedIn: 500,
      plannedOut: 700,
    });
    expect(r.projectedSpend).toBe(11_056);
  });

  it("останній день місяця: темпу вже немає, лишається факт", () => {
    const r = forecastMonthSpend({ ...month, daysPassed: 31, funds: 0 });
    expect(r.projectedSpend).toBe(10_556);
    expect(r.capped).toBe(false);
  });

  it("неповні гроші роблять ненадійним лише обрізаний прогноз", () => {
    const unknown = { ...month, fundsKnown: false };
    expect(forecastMonthSpend(unknown).reliable).toBe(true);
    expect(forecastMonthSpend({ ...unknown, funds: 0 }).reliable).toBe(false);
  });
});

describe("areFundsKnown", () => {
  const uah = { id: "uah", balance: 100_00, currencyCode: 980 };
  const usd = { id: "usd", balance: 50_00, currencyCode: 840 };
  const base = {
    accounts: [uah],
    hiddenAccounts: [],
    fxRates: {},
    cashBalanceMinor: null,
    hasManualRecords: false,
  };

  it("гривневий рахунок із балансом: гроші відомі", () => {
    expect(areFundsKnown(base)).toBe(true);
  });

  it("валютний рахунок відомий лише з курсом, схований чи порожній не заважає", () => {
    const accounts = [uah, usd];
    expect(areFundsKnown({ ...base, accounts })).toBe(false);
    expect(areFundsKnown({ ...base, accounts, fxRates: { 840: 41.5 } })).toBe(
      true,
    );
    expect(areFundsKnown({ ...base, accounts, hiddenAccounts: ["usd"] })).toBe(
      true,
    );
    expect(
      areFundsKnown({ ...base, accounts: [uah, { ...usd, balance: 0 }] }),
    ).toBe(true);
  });

  it("банк ще не віддав баланс: гроші невідомі", () => {
    expect(
      areFundsKnown({
        ...base,
        accounts: [uah, { id: "new", currencyCode: 980 }],
      }),
    ).toBe(false);
  });

  it("ручні записи без рахунку готівки: гроші невідомі, з рахунком відомі", () => {
    const manual = { ...base, hasManualRecords: true };
    expect(areFundsKnown(manual)).toBe(false);
    expect(areFundsKnown({ ...manual, cashBalanceMinor: 0 })).toBe(true);
  });

  it("без банку гроші відомі лише з рахунком готівки", () => {
    expect(areFundsKnown({ ...base, accounts: [] })).toBe(false);
    expect(
      areFundsKnown({ ...base, accounts: [], cashBalanceMinor: 500_00 }),
    ).toBe(true);
  });
});
