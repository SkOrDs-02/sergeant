import { describe, expect, it } from "vitest";

import { accountCurrencySymbol } from "./accountCurrencySymbol";

describe("accountCurrencySymbol", () => {
  it("числовий код Monobank дає свій символ, а не «€» для всього іншого", () => {
    expect(accountCurrencySymbol(980)).toBe("₴");
    expect(accountCurrencySymbol(840)).toBe("$");
    expect(accountCurrencySymbol(978)).toBe("€");
    expect(accountCurrencySymbol(985)).toBe("zł");
    expect(accountCurrencySymbol(826)).toBe("£");
  });

  it("невідомий код лишається без символу", () => {
    expect(accountCurrencySymbol(392)).toBe("");
    expect(accountCurrencySymbol(0)).toBe("");
  });

  it("рахунок Привату без числового коду бере літерну валюту", () => {
    expect(accountCurrencySymbol(undefined, "USD")).toBe("$");
    expect(accountCurrencySymbol(undefined, "eur")).toBe("€");
    expect(accountCurrencySymbol(undefined, "PLN")).toBe("PLN");
    expect(accountCurrencySymbol(undefined)).toBe("");
    expect(accountCurrencySymbol(undefined, 840)).toBe("");
  });
});
