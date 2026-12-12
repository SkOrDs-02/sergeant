import { describe, expect, it } from "vitest";

import {
  getSubscriptionAmountMeta,
  txAmountCurrencyCode,
} from "../domain/subscriptionUtils.js";
import { accountAmountOf } from "./foreignAccountTx.js";

describe("accountAmountOf: єдине джерело валюти рахунку", () => {
  it("USD-картка з гривневою покупкою без accountCurrencyCode: валюта невідома, не гривня", () => {
    expect(
      accountAmountOf({
        amount: -999,
        operationAmount: -41500,
        currencyCode: 980,
      }),
    ).toEqual({ minor: -999, currencyCode: null });
  });

  it("суми однакові: валюта рахунку = валюта операції", () => {
    expect(
      accountAmountOf({
        amount: -999,
        operationAmount: -999,
        currencyCode: 840,
      }),
    ).toEqual({ minor: -999, currencyCode: 840 });
  });

  it("гривневий рахунок із валютною покупкою лишається гривневим", () => {
    expect(
      accountAmountOf({
        amount: -41500,
        operationAmount: -999,
        currencyCode: 840,
      }),
    ).toEqual({ minor: -41500, currencyCode: 980 });
  });

  it("явний accountCurrencyCode виграє; з amountUah сума вже гривнева", () => {
    expect(
      accountAmountOf({ amount: -999, accountCurrencyCode: 840 }).currencyCode,
    ).toBe(840);
    expect(
      accountAmountOf({
        amount: -41500,
        accountCurrencyCode: 840,
        amountUah: -41500,
      }).currencyCode,
    ).toBe(980);
  });

  it("ручні й старі записи: currencyCode або гривня; null/порожнє не падає", () => {
    expect(
      accountAmountOf({ amount: -100, currencyCode: 840 }).currencyCode,
    ).toBe(840);
    expect(accountAmountOf({ amount: -100 }).currencyCode).toBe(980);
    expect(accountAmountOf(null)).toEqual({ minor: 0, currencyCode: 980 });
    expect(accountAmountOf({ amount: Number.NaN }).minor).toBe(0);
  });
});

describe("txAmountCurrencyCode / getSubscriptionAmountMeta: невідома валюта", () => {
  const usdCardTx = {
    id: "n",
    amount: -999,
    operationAmount: -41500,
    currencyCode: 980,
    time: 1,
    description: "Netflix",
  };

  it("txAmountCurrencyCode повертає null, а не 980", () => {
    expect(txAmountCurrencyCode(usdCardTx)).toBeNull();
  });

  it("символ порожній, а не ₴; centи не видаються за гривні", () => {
    const meta = getSubscriptionAmountMeta({ keyword: "netflix" }, [usdCardTx]);
    expect(meta.amount).toBe(9.99);
    expect(meta.currency).toBe("");
    expect(meta.currencyCode).toBeNull();
  });

  it("відомі валюти як і раніше мають символ", () => {
    const meta = getSubscriptionAmountMeta({ keyword: "netflix" }, [
      { ...usdCardTx, accountCurrencyCode: 840 },
    ]);
    expect(meta.currency).toBe("$");
    expect(meta.currencyCode).toBe(840);
  });
});
