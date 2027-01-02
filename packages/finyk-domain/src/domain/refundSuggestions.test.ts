import { describe, expect, it } from "vitest";

import {
  refundSuggestionPairKey,
  suggestRefundLinks,
  type RefundTxLike,
} from "./refundMatching.js";

const DAY = 86_400;
const BASE = 1_760_000_000;

const tx = (
  id: string,
  amount: number,
  time: number,
  description: string,
  extra: Partial<RefundTxLike> = {},
): RefundTxLike => ({ id, amount, time, description, ...extra });

describe("suggestRefundLinks", () => {
  const debit = tx("d", -10_000, BASE, "Rozetka");

  it("пропускає відсутні й нульові записи поруч із частковим поверненням", () => {
    const refund = tx("r", 4_000, BASE + DAY, "Повернення Rozetka");
    const valid = suggestRefundLinks([debit, refund]);
    expect(valid).toHaveLength(1);
    expect(
      suggestRefundLinks([
        null,
        debit,
        tx("zero", 0, BASE, "Rozetka"),
        undefined,
        refund,
      ]),
    ).toEqual(valid);
  });

  it("часткове повернення з префіксом і єдиною витратою: high", () => {
    expect(
      suggestRefundLinks([
        debit,
        tx("r", 4_000, BASE + 20 * DAY, "Повернення Rozetka"),
      ]),
    ).toEqual([
      {
        refundTxId: "r",
        originalTxId: "d",
        confidence: "high",
        amountMinor: 4_000,
        timeDeltaSeconds: 20 * DAY,
      },
    ]);
  });

  it("кілька часткових повернень, поки сума не перевищить витрату", () => {
    const out = suggestRefundLinks([
      debit,
      tx("r1", 4_000, BASE + 1 * DAY, "Повернення коштів Rozetka"),
      tx("r2", 4_000, BASE + 2 * DAY, "Повернення Rozetka"),
      tx("r3", 4_000, BASE + 3 * DAY, "Повернення Rozetka"),
    ]);
    expect(out.map((s) => s.refundTxId)).toEqual(["r1", "r2"]);
  });

  it("переказ людині і зворотний переказ від неї (MCC 4829) не пропонується", () => {
    expect(
      suggestRefundLinks([
        tx("d", -100_000, BASE, "Іван Петренко", { mcc: 4829 }),
        tx("c", 100_000, BASE + DAY, "Іван Петренко", { mcc: 4829 }),
      ]),
    ).toEqual([]);
    expect(
      suggestRefundLinks([
        tx("d", -100_000, BASE, "Іван Петренко"),
        tx("c", 100_000, BASE + DAY, "Іван Петренко", {
          categoryId: "internal_transfer",
        }),
      ]),
    ).toEqual([]);
  });

  it("межі: більше за витрату, поза 60 днів, раніше за списання, інший мерчант, кешбек", () => {
    expect(
      suggestRefundLinks([
        debit,
        tx("r", 10_001, BASE + DAY, "Повернення Rozetka"),
      ]),
    ).toEqual([]);
    expect(
      suggestRefundLinks([
        debit,
        tx("r", 100, BASE + 61 * DAY, "Повернення Rozetka"),
      ]),
    ).toEqual([]);
    expect(
      suggestRefundLinks([
        debit,
        tx("r", 100, BASE - DAY, "Повернення Rozetka"),
      ]),
    ).toEqual([]);
    expect(
      suggestRefundLinks([
        debit,
        tx("r", 100, BASE + DAY, "Повернення Foxtrot"),
      ]),
    ).toEqual([]);
    expect(
      suggestRefundLinks([debit, tx("r", 100, BASE + DAY, "Кешбек Rozetka")]),
    ).toEqual([]);
    expect(
      suggestRefundLinks(
        [
          debit,
          tx("r", 100, BASE + DAY, "Повернення Rozetka", { accountId: "x" }),
        ].map((t) => (t.id === "d" ? { ...t, accountId: "y" } : t)),
      ),
    ).toEqual([]);
    expect(suggestRefundLinks(null)).toEqual([]);
  });

  it("точна пара «Скасування.» не дублюється: це робить findCancellationPairs", () => {
    expect(
      suggestRefundLinks([
        debit,
        tx("c", 10_000, BASE + DAY, "Скасування. Rozetka"),
      ]),
    ).toEqual([]);
  });

  it("впевненість: без префікса й одна витрата medium, без префікса й дві low, з префіксом і двома medium", () => {
    const d2 = tx("d2", -9_000, BASE + DAY, "Rozetka");
    const plain = tx("r", 3_000, BASE + 2 * DAY, "Rozetka");
    expect(suggestRefundLinks([debit, plain])[0]?.confidence).toBe("medium");
    const two = suggestRefundLinks([debit, d2, plain]);
    expect(two[0]).toMatchObject({ originalTxId: "d2", confidence: "low" });
    expect(
      suggestRefundLinks([
        debit,
        d2,
        tx("r", 3_000, BASE + 2 * DAY, "Повернення Rozetka"),
      ])[0]?.confidence,
    ).toBe("medium");
  });

  it("ключ пари стабільний", () => {
    expect(
      refundSuggestionPairKey({ refundTxId: "r", originalTxId: "d" }),
    ).toBe("d:r");
  });
});
