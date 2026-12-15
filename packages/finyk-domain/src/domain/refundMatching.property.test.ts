import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  findCancellationPairs,
  findCancelledTxIds,
  REFUND_CLOCK_SKEW_SECONDS,
  REFUND_MAX_GAP_DAYS,
  refundSuggestionPairKey,
  suggestRefundLinks,
  type RefundTxLike,
} from "./refundMatching";

const T0 = Date.UTC(2026, 2, 28, 20) / 1000;

// Мало мерчантів і сум, часті збіги секунд: саме тут живуть нічиї.
const rowArb = fc.record({
  id: fc.string({ minLength: 1, maxLength: 4 }),
  sign: fc.constantFrom(-1, 1),
  amount: fc.constantFrom(18_900, 50_000, 12_345),
  // Щільні 10 днів дають нічиї, рідкі 70 днів виводять пари за вікно в 60.
  time: fc
    .oneof(fc.integer({ min: 0, max: 40 }), fc.integer({ min: 0, max: 280 }))
    .map((h) => T0 + h * 3_600 * 6),
  merchant: fc.constantFrom("Uklon", "Rozetka", "Bolt"),
  prefix: fc.constantFrom("", "Скасування. ", "Повернення коштів "),
  accountId: fc.constantFrom("black", "white"),
});

const listArb = fc
  .uniqueArray(rowArb, { selector: (r) => r.id, maxLength: 30 })
  .map((rows) =>
    rows.map((r): RefundTxLike => ({
      id: r.id,
      amount: r.sign * r.amount,
      time: r.time,
      description: r.sign > 0 ? `${r.prefix}${r.merchant}` : r.merchant,
      accountId: r.accountId,
    })),
  );

function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = seed >>> 0 || 7;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const pairKey = (p: { debit: RefundTxLike; credit: RefundTxLike }) =>
  `${p.debit.id}:${p.credit.id}`;

describe("findCancellationPairs", () => {
  it("кожна операція щонайбільше в одній парі; ноги рівні, протилежні, у вікні", () => {
    fc.assert(
      fc.property(listArb, (txs) => {
        const pairs = findCancellationPairs(txs);
        const used = new Set<string>();
        for (const p of pairs) {
          expect(used.has(p.debit.id) || used.has(p.credit.id)).toBe(false);
          used.add(p.debit.id);
          used.add(p.credit.id);
          expect(p.debit.amount).toBe(-p.credit.amount);
          expect(p.gapMs).toBeGreaterThanOrEqual(
            -REFUND_CLOCK_SKEW_SECONDS * 1000,
          );
          expect(p.gapMs).toBeLessThanOrEqual(REFUND_MAX_GAP_DAYS * 86_400_000);
          expect(p.debit.accountId).toBe(p.credit.accountId);
        }
      }),
    );
  });

  it("не залежить від порядку операцій", () => {
    fc.assert(
      fc.property(listArb, fc.integer(), (txs, seed) => {
        const a = findCancellationPairs(txs).map(pairKey).sort();
        const b = findCancellationPairs(shuffled(txs, seed))
          .map(pairKey)
          .sort();
        expect(b).toEqual(a);
      }),
    );
  });
});

describe("suggestRefundLinks", () => {
  it("повернення пропонується щонайбільше раз, сума повернень не більша за витрату", () => {
    fc.assert(
      fc.property(listArb, (txs) => {
        const out = suggestRefundLinks(txs);
        const byId = new Map(txs.map((t) => [t.id, t]));
        const refunds = new Set<string>();
        const returned = new Map<string, number>();
        const cancelled = findCancelledTxIds(txs);
        for (const s of out) {
          expect(refunds.has(s.refundTxId)).toBe(false);
          refunds.add(s.refundTxId);
          expect(
            cancelled.has(s.refundTxId) || cancelled.has(s.originalTxId),
          ).toBe(false);
          const refund = byId.get(s.refundTxId);
          expect(refund?.amount).toBe(s.amountMinor);
          returned.set(
            s.originalTxId,
            (returned.get(s.originalTxId) ?? 0) + s.amountMinor,
          );
        }
        for (const [orig, sum] of returned) {
          expect(sum).toBeLessThanOrEqual(-(byId.get(orig)?.amount ?? 0));
        }
      }),
    );
  });

  // Відмову «Не пропонувати знову» памʼятає ключ пари. Якщо при іншому
  // порядку списку повернення чіпляється до іншої, рівноцінної витрати, ключ
  // міняється, і людину питають про те саме повернення вдруге.
  it("пари не залежать від порядку операцій", () => {
    fc.assert(
      fc.property(listArb, fc.integer(), (txs, seed) => {
        const a = suggestRefundLinks(txs).map(refundSuggestionPairKey).sort();
        const b = suggestRefundLinks(shuffled(txs, seed))
          .map(refundSuggestionPairKey)
          .sort();
        expect(b).toEqual(a);
      }),
    );
  });

  it("подвійне списання тієї ж секунди: повернення привʼязується детерміновано", () => {
    const debitA: RefundTxLike = {
      id: "a",
      amount: -18_900,
      time: T0,
      description: "Uklon",
    };
    const debitB: RefundTxLike = {
      id: "b",
      amount: -18_900,
      time: T0,
      description: "Uklon",
    };
    const refund: RefundTxLike = {
      id: "r",
      amount: 18_900,
      time: T0 + 86_400,
      description: "Повернення коштів Uklon",
    };
    const ab = suggestRefundLinks([debitA, debitB, refund]);
    const ba = suggestRefundLinks([debitB, debitA, refund]);
    expect(ab.map((s) => s.originalTxId)).toEqual(
      ba.map((s) => s.originalTxId),
    );
  });
});
