import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../../core/syncEngine/enqueueOutboxUpsert.js", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));

import { applyFinykDualWriteOps } from "../adapter.js";
import {
  EMPTY_FINYK_STATE,
  diffFinykDualWriteOps,
  type FinykDualWriteState,
} from "../diff.js";
import { createTestSqlite, type TestSqliteHandle } from "./testSqlite.js";

const USER = "u-stress";
let handle: TestSqliteHandle;

beforeEach(async () => {
  handle = await createTestSqlite();
});
afterEach(() => handle.close());

const ts = (i: number) =>
  new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();

const idArb = fc.constantFrom("a", "b", "c", "d", "e");
const stateArb: fc.Arbitrary<FinykDualWriteState> = fc
  .record({
    hidden: fc.uniqueArray(idArb, { maxLength: 5 }),
    expenses: fc.uniqueArray(
      fc.record({ id: idArb, v: fc.integer({ min: 0, max: 2 }) }),
      { selector: (e) => e.id, maxLength: 5 },
    ),
    cats: fc.uniqueArray(
      fc.record({
        transactionId: idArb,
        categoryId: fc.constantFrom("food", "cafe"),
      }),
      { selector: (e) => e.transactionId, maxLength: 5 },
    ),
    notes: fc.uniqueArray(
      fc.record({ transactionId: idArb, note: fc.constantFrom("x", "y") }),
      { selector: (e) => e.transactionId, maxLength: 5 },
    ),
  })
  .map((r) => ({
    ...EMPTY_FINYK_STATE,
    hiddenTransactions: r.hidden.map((id) => ({ id })),
    manualExpenses: r.expenses.map((e) => ({
      id: e.id,
      dataJson: JSON.stringify({ id: e.id, amount: e.v }),
    })),
    txCategories: r.cats,
    txNotes: r.notes,
  }));

async function live(client: TestSqliteHandle["client"]) {
  const q = async (sql: string) =>
    (await client.all<Record<string, string>>(sql, [USER]))
      .map((r) => Object.values(r).join("="))
      .sort();
  return {
    hidden: await q(
      "SELECT transaction_id FROM finyk_hidden_transactions WHERE user_id = ? AND deleted_at IS NULL",
    ),
    expenses: await q(
      "SELECT id, data_json FROM finyk_manual_expenses WHERE user_id = ? AND deleted_at IS NULL",
    ),
    cats: await q(
      "SELECT transaction_id, category_id FROM finyk_tx_categories WHERE user_id = ? AND deleted_at IS NULL",
    ),
    notes: await q(
      "SELECT transaction_id, note FROM finyk_tx_notes WHERE user_id = ? AND deleted_at IS NULL",
    ),
  };
}

function expected(s: FinykDualWriteState) {
  return {
    hidden: s.hiddenTransactions.map((e) => e.id).sort(),
    expenses: s.manualExpenses.map((e) => `${e.id}=${e.dataJson}`).sort(),
    cats: s.txCategories
      .map((e) => `${e.transactionId}=${e.categoryId}`)
      .sort(),
    notes: s.txNotes.map((e) => `${e.transactionId}=${e.note}`).sort(),
  };
}

describe("dual-write у справжній SQLite: послідовність станів", () => {
  it("після кожного кроку живі рядки дорівнюють стану, включно з воскресінням після видалення", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(stateArb, { minLength: 1, maxLength: 8 }),
        async (states) => {
          handle.close();
          handle = await createTestSqlite();
          let prev = EMPTY_FINYK_STATE;
          for (const [i, next] of states.entries()) {
            const res = await applyFinykDualWriteOps(
              handle.client,
              diffFinykDualWriteOps(prev, next),
              { userId: USER, clientTs: ts(i + 1) },
            );
            expect(res.errored).toBe(0);
            expect(await live(handle.client)).toEqual(expected(next));
            prev = next;
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  it("повторне накладання тих самих опів з тією ж міткою нічого не змінює", async () => {
    await fc.assert(
      fc.asyncProperty(stateArb, stateArb, async (a, b) => {
        handle.close();
        handle = await createTestSqlite();
        await applyFinykDualWriteOps(
          handle.client,
          diffFinykDualWriteOps(EMPTY_FINYK_STATE, a),
          {
            userId: USER,
            clientTs: ts(1),
          },
        );
        const ops = diffFinykDualWriteOps(a, b);
        await applyFinykDualWriteOps(handle.client, ops, {
          userId: USER,
          clientTs: ts(2),
        });
        const once = await live(handle.client);
        await applyFinykDualWriteOps(handle.client, ops, {
          userId: USER,
          clientTs: ts(2),
        });
        expect(await live(handle.client)).toEqual(once);
      }),
      { numRuns: 40 },
    );
  });

  it("запізнілий старий крок не воскрешає видалене новішим кроком", async () => {
    await fc.assert(
      fc.asyncProperty(stateArb, stateArb, async (a, b) => {
        handle.close();
        handle = await createTestSqlite();
        const opsA = diffFinykDualWriteOps(EMPTY_FINYK_STATE, a);
        const opsAB = diffFinykDualWriteOps(a, b);
        await applyFinykDualWriteOps(handle.client, opsA, {
          userId: USER,
          clientTs: ts(1),
        });
        await applyFinykDualWriteOps(handle.client, opsAB, {
          userId: USER,
          clientTs: ts(3),
        });
        // The first batch replayed late (journal retry) with its old stamp.
        await applyFinykDualWriteOps(handle.client, opsA, {
          userId: USER,
          clientTs: ts(1),
        });
        expect(await live(handle.client)).toEqual(expected(b));
      }),
      { numRuns: 40 },
    );
  });
});

describe("dual-write у справжній SQLite: обсяг", () => {
  it("10 тис. ручних записів одним пакетом, потім видалення половини", async () => {
    const n = 10_000;
    const big: FinykDualWriteState = {
      ...EMPTY_FINYK_STATE,
      manualExpenses: Array.from({ length: n }, (_, i) => ({
        id: `mx_${i}`,
        dataJson: `{"id":"mx_${i}","amount":${i}}`,
      })),
    };
    const t0 = performance.now();
    const r1 = await applyFinykDualWriteOps(
      handle.client,
      diffFinykDualWriteOps(EMPTY_FINYK_STATE, big),
      { userId: USER, clientTs: ts(1) },
    );
    const half: FinykDualWriteState = {
      ...big,
      manualExpenses: big.manualExpenses.filter((_, i) => i % 2 === 0),
    };
    const r2 = await applyFinykDualWriteOps(
      handle.client,
      diffFinykDualWriteOps(big, half),
      { userId: USER, clientTs: ts(2) },
    );
    expect(r1.errored + r2.errored).toBe(0);
    expect((await live(handle.client)).expenses).toHaveLength(n / 2);
    expect(performance.now() - t0).toBeLessThan(30_000);
  });
});
