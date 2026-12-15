import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  matchReceiptsToTransactions,
  type MonoTxForReceiptMatching,
  type ReceiptForMatching,
} from "./receiptMatching";

// Північ київської доби 25-26.10.2026 і перехід на зимовий час у ту ж ніч.
const T0 = Date.UTC(2026, 9, 24, 21);
const AMOUNTS = [12_345, 50_000, 9_999];

const receiptsArb = fc.uniqueArray(
  fc.record({
    receiptId: fc.string({ minLength: 1, maxLength: 4 }).map((s) => `R${s}`),
    totalKop: fc.constantFrom(...AMOUNTS),
    purchasedAtMs: fc
      .integer({ min: 0, max: 72 })
      .map((h) => T0 + h * 3_600_000),
  }),
  { selector: (r) => r.receiptId, maxLength: 10 },
);

const txsArb = fc.uniqueArray(
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 4 }).map((s) => `t${s}`),
    amountKop: fc.constantFrom(...AMOUNTS).map((a) => -a),
    timeSeconds: fc
      .integer({ min: 0, max: 72 })
      .map((h) => (T0 + h * 3_600_000) / 1000),
    mcc: fc.constantFrom(5411, 5812, null),
    description: fc.constantFrom(
      "Сільпо",
      "АТБ",
      "Поповнення Власного рахунку Сільпо",
      null,
    ),
    receiptId: fc.option(
      fc.string({ minLength: 1, maxLength: 4 }).map((s) => `R${s}`),
      {
        nil: null,
        freq: 3,
      },
    ),
  }),
  { selector: (t) => t.id, maxLength: 14 },
);

function normalized(r: ReturnType<typeof matchReceiptsToTransactions>) {
  return {
    matches: r.matches
      .map((m) => `${m.receiptId}>${m.transactionId}:${m.confidence}`)
      .sort(),
    unmatched: [...r.unmatchedReceiptIds].sort(),
    ambiguous: [...r.ambiguousReceiptIds].sort(),
  };
}

describe("matchReceiptsToTransactions", () => {
  it("кожен чек рівно в одному стані, кожна транзакція в щонайбільше одному лінку", () => {
    fc.assert(
      fc.property(receiptsArb, txsArb, (receipts, txs) => {
        const r = matchReceiptsToTransactions(receipts, txs);
        const states = [
          ...r.matches.map((m) => m.receiptId),
          ...r.unmatchedReceiptIds,
          ...r.ambiguousReceiptIds,
        ];
        expect(states.sort()).toEqual(receipts.map((x) => x.receiptId).sort());
        const txIds = r.matches.map((m) => m.transactionId);
        expect(new Set(txIds).size).toBe(txIds.length);
      }),
    );
  });

  it("лінк за сумою і днем: точна сума, ±1 київська доба, лише покупка", () => {
    fc.assert(
      fc.property(receiptsArb, txsArb, (receipts, txs) => {
        const r = matchReceiptsToTransactions(receipts, txs);
        const byR = new Map(receipts.map((x) => [x.receiptId, x]));
        const byT = new Map(txs.map((x) => [x.id, x]));
        for (const m of r.matches) {
          const receipt = byR.get(m.receiptId) as ReceiptForMatching;
          const tx = byT.get(m.transactionId) as MonoTxForReceiptMatching;
          expect(tx.description ?? "").not.toMatch(/власн/iu);
          if (m.confidence !== "amount_date") continue;
          expect(-tx.amountKop).toBe(receipt.totalKop);
          expect(
            Math.abs(tx.timeSeconds * 1000 - receipt.purchasedAtMs),
          ).toBeLessThan(3 * 86_400_000);
        }
      }),
    );
  });

  it("не залежить від порядку чеків і транзакцій", () => {
    fc.assert(
      fc.property(receiptsArb, txsArb, (receipts, txs) => {
        const a = normalized(matchReceiptsToTransactions(receipts, txs));
        const b = normalized(
          matchReceiptsToTransactions(
            [...receipts].reverse(),
            [...txs].reverse(),
          ),
        );
        expect(b).toEqual(a);
      }),
    );
  });

  it("нічия двох чеків за одну транзакцію не матчить жоден", () => {
    const tx: MonoTxForReceiptMatching = {
      id: "t",
      amountKop: -50_000,
      timeSeconds: T0 / 1000 + 3_600,
      mcc: 5411,
    };
    const r = matchReceiptsToTransactions(
      [
        { receiptId: "A", totalKop: 50_000, purchasedAtMs: T0 + 3_600_000 },
        { receiptId: "B", totalKop: 50_000, purchasedAtMs: T0 + 3_600_000 },
      ],
      [tx],
    );
    expect(r.matches).toEqual([]);
    expect(r.ambiguousReceiptIds.sort()).toEqual(["A", "B"]);
  });
});
