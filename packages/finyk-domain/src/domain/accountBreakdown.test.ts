// Status: Active.
import { describe, expect, it } from "vitest";

import { INTERNAL_TRANSFER_ID } from "../constants";
import { netSpendWithRefunds } from "../lib/refundNetSpend.js";
import { aggregateSpendingByAccount } from "./accountBreakdown.js";

const refund = {
  txId: "refund",
  timeMs: Date.parse("2026-07-15T10:00:00Z"),
  categoryId: "food",
  amountMinor: 4000,
};
const expenses = [
  { id: "a", accountId: "a-card", categoryId: "food", amount: -10_000 },
  { id: "b", accountId: "b-card", categoryId: "food", amount: -2000 },
];

describe("витрати за рахунками з поверненнями", () => {
  it("зменшує витрати рахунку надходження й лишає попередній період без змін", () => {
    const transactions = [
      ...expenses,
      { id: refund.txId, accountId: "a-card", amount: refund.amountMinor },
    ];
    const opts = {
      excludedTxIds: new Set(["refund"]),
      refundCredits: [refund],
    };
    expect(aggregateSpendingByAccount(transactions, opts)).toEqual([
      { accountKey: "a-card", spentMinor: 6000 },
      { accountKey: "b-card", spentMinor: 2000 },
    ]);
    expect(aggregateSpendingByAccount(expenses)).toEqual([
      { accountKey: "a-card", spentMinor: 10_000 },
      { accountKey: "b-card", spentMinor: 2000 },
    ]);
  });

  it("списує спочатку з рахунку повернення, потім з інших у сталому порядку", () => {
    const transactions = [
      { id: "z", accountId: "z-card", categoryId: "food", amount: -5000 },
      ...expenses,
      { id: refund.txId, _accountId: "b-card", amount: refund.amountMinor },
    ];
    const opts = { refundCredits: [refund] };
    const expected = [
      { accountKey: "a-card", spentMinor: 8000 },
      { accountKey: "z-card", spentMinor: 5000 },
    ];
    expect(aggregateSpendingByAccount(transactions, opts)).toEqual(expected);
    expect(
      aggregateSpendingByAccount([...transactions].reverse(), opts),
    ).toEqual(expected);
  });

  it("зберігає підсумок із кількома поверненнями, якщо в одному немає рядка рахунку", () => {
    const transactions = [
      ...expenses,
      { id: "credit-2", accountId: "b-card", amount: 500 },
    ];
    const credits = [{ ...refund, txId: "credit-2", amountMinor: 500 }, refund];
    expect(
      aggregateSpendingByAccount(transactions, { refundCredits: credits }),
    ).toEqual([
      { accountKey: "a-card", spentMinor: 6000 },
      { accountKey: "b-card", spentMinor: 1500 },
    ]);
  });

  it("враховує повернення на картку без покупок у вибраному періоді", () => {
    const credit = { ...refund, amountMinor: 2400 };
    const transactions = [
      { id: "shop-1", accountId: "a-card", categoryId: "food", amount: -1500 },
      { id: "shop-2", accountId: "a-card", categoryId: "food", amount: -1200 },
      { id: "bus", accountId: "b-card", categoryId: "transport", amount: -700 },
      { id: credit.txId, accountId: "new-card", amount: credit.amountMinor },
    ];
    const opts = { refundCredits: [credit] };

    const rows = aggregateSpendingByAccount(transactions, opts);
    expect(rows).toEqual([
      { accountKey: "b-card", spentMinor: 700 },
      { accountKey: "a-card", spentMinor: 300 },
    ]);
    expect(rows.reduce((sum, row) => sum + row.spentMinor, 0)).toBe(
      Math.round(netSpendWithRefunds({ transactions, ...opts }).netTotal * 100),
    );
  });

  it("переносить наступне повернення на інший рахунок після вичерпання витрат першого", () => {
    const credits = [
      { ...refund, txId: "refund-1", amountMinor: 2000 },
      {
        ...refund,
        txId: "refund-2",
        amountMinor: 1500,
        timeMs: refund.timeMs + 1000,
      },
    ];
    const transactions = [
      { id: "shop-1", accountId: "a-card", categoryId: "food", amount: -2000 },
      { id: "shop-2", accountId: "b-card", categoryId: "food", amount: -3000 },
      ...credits.map(({ txId, amountMinor }) => ({
        id: txId,
        accountId: "a-card",
        amount: amountMinor,
      })),
    ];

    expect(
      aggregateSpendingByAccount(transactions, { refundCredits: credits }),
    ).toEqual([{ accountKey: "b-card", spentMinor: 1500 }]);
  });

  it("не створює рядок витрат для транзакції, розподіленої цілком як переказ", () => {
    const transactions = [
      { id: "split-transfer", accountId: "a-card", amount: -10_000 },
      { id: "groceries", accountId: "b-card", amount: -2000 },
    ];
    const opts = {
      txSplits: {
        "split-transfer": [{ categoryId: INTERNAL_TRANSFER_ID, amount: 100 }],
      },
    };

    expect(aggregateSpendingByAccount(transactions, opts)).toEqual([
      { accountKey: "b-card", spentMinor: 2000 },
    ]);
  });

  it("обмежує повернення витратами своєї категорії й враховує спліти до копійки", () => {
    const transactions = [
      { id: "split", accountId: "a-card", amount: -5000 },
      { id: "other", accountId: "b-card", amount: -1201 },
      { id: "overridden", accountId: "c-card", amount: -213 },
      { id: refund.txId, accountId: "a-card", amount: refund.amountMinor },
    ];
    const opts = {
      txSplits: {
        split: [
          { categoryId: "food", amount: 10.01 },
          { categoryId: "restaurant", amount: 10.02 },
          { categoryId: INTERNAL_TRANSFER_ID, amount: 29.97 },
        ],
      },
      txCategories: { other: "restaurant", overridden: "food" },
      refundCredits: [refund],
    };
    const rows = aggregateSpendingByAccount(transactions, opts);
    expect(rows).toEqual([
      { accountKey: "b-card", spentMinor: 1201 },
      { accountKey: "a-card", spentMinor: 1002 },
    ]);
    expect(rows.reduce((sum, row) => sum + row.spentMinor, 0)).toBe(
      Math.round(netSpendWithRefunds({ transactions, ...opts }).netTotal * 100),
    );
  });
});
