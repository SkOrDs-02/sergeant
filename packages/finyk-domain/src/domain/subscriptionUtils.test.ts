// Pure-helpers `subscriptionUtils`: знаходження "останньої релевантної"
// транзакції підписки (manual link → keyword) та згортка amount/currency
// для UI.
import { describe, expect, it } from "vitest";

import {
  getLastTxForSubscription,
  getSubscriptionAmountMeta,
  getSubscriptionChargeHistory,
  getSubscriptionsTotals,
  detectSubscriptionPriceChange,
  normalizeSubscriptionShape,
} from "./subscriptionUtils.js";
import { CURRENCY } from "../constants.js";

describe("getLastTxForSubscription", () => {
  it("повертає null коли transactions порожні", () => {
    expect(getLastTxForSubscription({}, [])).toBeNull();
  });

  it("повертає null коли transactions null/undefined-like (false-y)", () => {
    // У сигнатурі — required, але код перевіряє `!transactions || !length`.
    // Покриваємо guard.
    expect(getLastTxForSubscription({}, null as unknown as never[])).toBeNull();
  });

  it("повертає привʼязану tx, якщо linkedTxId знайдено і вона витратна", () => {
    const transactions = [
      { id: "t1", amount: -200_00, time: 1_700_000_000 },
      { id: "t2", amount: -100_00, time: 1_700_010_000 }, // новіша
    ];
    const r = getLastTxForSubscription({ linkedTxId: "t1" }, transactions);
    expect(r?.id).toBe("t1");
  });

  it("ігнорує linkedTxId, якщо tx позитивна (надходження)", () => {
    const transactions = [
      { id: "t1", amount: 500_00, time: 1_700_000_000 },
      {
        id: "t2",
        amount: -100_00,
        time: 1_700_010_000,
        description: "Netflix",
      },
    ];
    // linkedTxId вказує на надходження, fallback до keyword
    const r = getLastTxForSubscription(
      { linkedTxId: "t1", keyword: "netflix" },
      transactions,
    );
    expect(r?.id).toBe("t2");
  });

  it("ігнорує linkedTxId, якщо tx не знайдена; падає назад на keyword", () => {
    const transactions = [
      {
        id: "t1",
        amount: -200_00,
        time: 1_700_000_000,
        description: "Spotify monthly",
      },
    ];
    const r = getLastTxForSubscription(
      { linkedTxId: "missing", keyword: "spotify" },
      transactions,
    );
    expect(r?.id).toBe("t1");
  });

  it("повертає null коли немає ні linkedTxId, ні keyword", () => {
    const transactions = [{ id: "t1", amount: -200_00, time: 1_700_000_000 }];
    expect(getLastTxForSubscription({}, transactions)).toBeNull();
  });

  it("trim + lowercase для keyword; ігнорує whitespace-only keyword", () => {
    const transactions = [
      {
        id: "t1",
        amount: -100_00,
        time: 1_700_000_000,
        description: "Netflix UA",
      },
    ];
    expect(
      getLastTxForSubscription({ keyword: "   " }, transactions),
    ).toBeNull();
    expect(
      getLastTxForSubscription({ keyword: "  NETFLIX  " }, transactions)?.id,
    ).toBe("t1");
  });

  it("вибирає найновішу keyword-match серед витратних tx", () => {
    const transactions = [
      {
        id: "old",
        amount: -100_00,
        time: 1_700_000_000,
        description: "Netflix",
      },
      {
        id: "new",
        amount: -100_00,
        time: 1_700_900_000,
        description: "Netflix",
      },
      {
        id: "income",
        amount: 100_00,
        time: 1_701_000_000,
        description: "Netflix refund",
      },
    ];
    const r = getLastTxForSubscription({ keyword: "netflix" }, transactions);
    expect(r?.id).toBe("new");
  });

  it("повертає null, якщо keyword-match не знайдений (всі без description або не збігаються)", () => {
    const transactions = [
      { id: "t1", amount: -100_00, time: 1_700_000_000 },
      {
        id: "t2",
        amount: -50_00,
        time: 1_700_010_000,
        description: "Coffee",
      },
    ];
    expect(
      getLastTxForSubscription({ keyword: "netflix" }, transactions),
    ).toBeNull();
  });

  it("трактує відсутній time як 0 (стабільне сортування)", () => {
    const transactions = [
      { id: "a", amount: -100_00, description: "Netflix" },
      {
        id: "b",
        amount: -100_00,
        time: 1_700_000_000,
        description: "Netflix",
      },
    ];
    // b має time > 0, a — 0 → b "новіша" і вертається першою
    const r = getLastTxForSubscription({ keyword: "netflix" }, transactions);
    expect(r?.id).toBe("b");
  });
});

describe("getSubscriptionAmountMeta", () => {
  it("повертає null amount + '₴' за замовчуванням, коли релевантної tx немає", () => {
    const meta = getSubscriptionAmountMeta({}, []);
    expect(meta).toEqual({ amount: null, currency: "₴", lastTx: null });
  });

  it("повертає null amount + '$' коли sub.currency === 'USD' і tx не знайдена", () => {
    const meta = getSubscriptionAmountMeta({ currency: "USD" }, []);
    expect(meta).toEqual({ amount: null, currency: "$", lastTx: null });
  });

  // Р20: підписка з пропозиції знає очікувану суму ще до першого збігу.
  it("без зіставленої tx показує expectedAmount замість «сума невідома»", () => {
    const meta = getSubscriptionAmountMeta(
      { keyword: "netflix", expectedAmount: 19_900 },
      [],
    );
    expect(meta).toEqual({ amount: 199, currency: "₴", lastTx: null });
  });

  it("зіставлена tx важить більше за expectedAmount", () => {
    const meta = getSubscriptionAmountMeta(
      { keyword: "netflix", expectedAmount: 19_900 },
      [{ id: "t", amount: -24_900, time: 1, description: "Netflix" }],
    );
    expect(meta.amount).toBe(249);
  });

  it("обчислює amount як |tx.amount/100| коли tx знайдена", () => {
    const transactions = [
      {
        id: "t1",
        amount: -349_00,
        time: 1_700_000_000,
        description: "Spotify",
        currencyCode: CURRENCY.UAH as number,
      },
    ];
    const meta = getSubscriptionAmountMeta(
      { keyword: "spotify" },
      transactions,
    );
    expect(meta.amount).toBe(349);
    expect(meta.currency).toBe("₴");
    expect(meta.lastTx?.id).toBe("t1");
  });

  it("повертає '$' коли last tx у USD (currencyCode === CURRENCY.USD)", () => {
    const transactions = [
      {
        id: "t1",
        amount: -1500_00,
        time: 1_700_000_000,
        description: "Netflix",
        currencyCode: CURRENCY.USD as number,
        operationAmount: -1500_00, // рахунок у тій самій валюті
      },
    ];
    const meta = getSubscriptionAmountMeta(
      { keyword: "netflix" },
      transactions,
    );
    expect(meta.amount).toBe(1500);
    expect(meta.currency).toBe("$");
  });
});

describe("D1: найновіше списання перемагає привʼязане", () => {
  const sep = Date.parse("2026-09-05T10:00:00+03:00") / 1000;
  const nov = Date.parse("2026-11-03T10:00:00+02:00") / 1000;
  const txs = [
    { id: "sep", amount: -199_00, time: sep, description: "Spotify" },
    { id: "nov", amount: -249_00, time: nov, description: "Spotify" },
  ];

  it("новіше списання за keyword бʼє привʼязане старе", () => {
    const meta = getSubscriptionAmountMeta(
      { linkedTxId: "sep", keyword: "spotify" },
      txs,
    );
    expect(meta.amount).toBe(249);
    expect(meta.lastTx?.id).toBe("nov");
  });

  it("привʼязане лишається, коли воно найновіше або keyword немає", () => {
    expect(
      getLastTxForSubscription({ linkedTxId: "sep", keyword: "spotify" }, [
        txs[0]!,
      ])?.id,
    ).toBe("sep");
    expect(getLastTxForSubscription({ linkedTxId: "sep" }, txs)?.id).toBe(
      "sep",
    );
  });
});

describe("D1: валюта суми = валюта рахунку", () => {
  it("гривневий рахунок із валютною покупкою показує ₴", () => {
    const meta = getSubscriptionAmountMeta({ keyword: "netflix" }, [
      {
        id: "n",
        amount: -41500,
        operationAmount: -999,
        currencyCode: 840,
        time: 1,
        description: "Netflix",
      },
    ]);
    expect(meta.amount).toBe(415);
    expect(meta.currency).toBe("₴");
  });

  it("відома валюта рахунку з accountCurrencyCode дає її символ", () => {
    const meta = getSubscriptionAmountMeta({ keyword: "netflix" }, [
      {
        id: "n",
        amount: -999,
        operationAmount: -41500,
        currencyCode: 980,
        accountCurrencyCode: 840,
        time: 1,
        description: "Netflix",
      },
    ]);
    expect(meta.currency).toBe("$");
  });
});

describe("підписки зі старими некоректними сумами", () => {
  const subscription = { keyword: "Netflix", expectedAmount: 5000 };

  it.each([NaN, Number.NEGATIVE_INFINITY])(
    "не рахує операцію з непридатною сумою %s списанням або зміною ціни",
    (amount) => {
      const valid = {
        id: "old",
        description: "Netflix",
        amount: -4999,
        time: 1,
      };
      const damaged = { ...valid, id: "new", amount, time: 2 };
      const transactions = [valid, damaged];
      expect(getSubscriptionChargeHistory(subscription, transactions)).toEqual([
        valid,
      ]);
      expect(getLastTxForSubscription(subscription, transactions)).toBe(valid);
      expect(
        detectSubscriptionPriceChange(subscription, transactions),
      ).toBeNull();
    },
  );

  it("відновлює очікувану суму зі старого поля, якщо нове пошкоджене", () => {
    const imported = normalizeSubscriptionShape({
      keyword: "Netflix",
      expectedAmount: Infinity,
      amount: 49.99,
    });
    expect(getSubscriptionAmountMeta(imported, [])).toEqual({
      amount: 49.99,
      currency: "₴",
      lastTx: null,
    });
  });

  it("залишає непридатні суми поза місячним і річним підсумками", () => {
    const missingAmount = { expectedAmount: Infinity, currency: "UAH" };
    const overflow = { expectedAmount: 1000, currency: "USD" };
    const valid = { expectedAmount: 4999, currency: "UAH" };
    expect(
      getSubscriptionsTotals([missingAmount, overflow, valid], [], {
        [CURRENCY.USD]: Number.MAX_VALUE,
      }),
    ).toEqual({
      perMonth: 49.99,
      perYear: 599.88,
      excluded: [overflow],
      noAmount: [missingAmount],
      needsBillingMonth: [],
    });
  });
});
