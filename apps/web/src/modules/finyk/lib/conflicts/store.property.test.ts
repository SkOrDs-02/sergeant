import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import {
  FINYK_MANUAL_EXPENSE_CONFLICT_LIMIT,
  __resetFinykManualExpenseConflictsForTests,
  dismissAllFinykManualExpenseConflicts,
  dismissFinykManualExpenseConflict,
  getFinykManualExpenseConflictsSnapshot,
  recordFinykManualExpenseConflict,
  subscribeFinykManualExpenseConflicts,
} from "./store";

afterEach(() => __resetFinykManualExpenseConflictsForTests());

type Op =
  | { t: "record"; id: string; n: number }
  | { t: "dismiss"; id: string }
  | { t: "dismissAll" };

// 40 ids against a cap of 25, so eviction actually happens.
const idArb = fc.integer({ min: 0, max: 39 }).map((i) => `tx-${i}`);
const opArb: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({
      t: fc.constant("record" as const),
      id: idArb,
      n: fc.nat(),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ t: fc.constant("dismiss" as const), id: idArb }),
  },
  { weight: 1, arbitrary: fc.constant({ t: "dismissAll" as const }) },
);

describe("сховище конфліктів ручних записів: модель", () => {
  it("будь-яка послідовність дій дає стан простої моделі «останній запис на id, FIFO-стеля»", () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 120 }), (ops) => {
        __resetFinykManualExpenseConflictsForTests();
        let notified = 0;
        subscribeFinykManualExpenseConflicts(() => notified++);
        let model: { id: string; n: number }[] = [];
        let expectedNotifies = 0;
        for (const op of ops) {
          const before = getFinykManualExpenseConflictsSnapshot();
          if (op.t === "record") {
            recordFinykManualExpenseConflict({
              transactionId: op.id,
              reason: "lww_conflict",
              localDataJson: String(op.n),
              attemptedClientTs: "2026-01-01T00:00:00.000Z",
              detectedAt: op.n,
            });
            model = [
              ...model.filter((c) => c.id !== op.id),
              { id: op.id, n: op.n },
            ].slice(-FINYK_MANUAL_EXPENSE_CONFLICT_LIMIT);
            expectedNotifies++;
          } else if (op.t === "dismiss") {
            const had = model.some((c) => c.id === op.id);
            dismissFinykManualExpenseConflict(op.id);
            model = model.filter((c) => c.id !== op.id);
            if (had) expectedNotifies++;
            else expect(getFinykManualExpenseConflictsSnapshot()).toBe(before);
          } else {
            if (model.length > 0) expectedNotifies++;
            dismissAllFinykManualExpenseConflicts();
            model = [];
          }
          const got = getFinykManualExpenseConflictsSnapshot().conflicts.map(
            (c) => ({
              id: c.transactionId,
              n: c.detectedAt,
            }),
          );
          expect(got).toEqual(model);
        }
        expect(notified).toBe(expectedNotifies);
      }),
    );
  });

  it("слухач, що кидає, не ламає запис і решту слухачів", () => {
    let calls = 0;
    subscribeFinykManualExpenseConflicts(() => {
      throw new Error("boom");
    });
    subscribeFinykManualExpenseConflicts(() => calls++);
    const origSetTimeout = globalThis.setTimeout;
    const thrown: unknown[] = [];
    globalThis.setTimeout = ((fn: () => void) => {
      try {
        fn();
      } catch (e) {
        thrown.push(e);
      }
      return 0;
    }) as unknown as typeof setTimeout;
    try {
      expect(
        recordFinykManualExpenseConflict({
          transactionId: "x",
          reason: "lww_conflict",
          localDataJson: "{}",
          attemptedClientTs: "2026-01-01T00:00:00.000Z",
          detectedAt: 1,
        }),
      ).toBe(1);
    } finally {
      globalThis.setTimeout = origSetTimeout;
    }
    expect(calls).toBe(1);
    expect(thrown).toHaveLength(1);
  });
});
