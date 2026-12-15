import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SqliteFinykCache } from "./sqliteReader";
import type { FinykDualWriteState } from "./sqliteWriter/diff";

const fakeCache: { value: SqliteFinykCache | null } = { value: null };
const written: { prev: FinykDualWriteState; next: FinykDualWriteState }[] = [];

vi.mock("./sqliteReader", async () => {
  const actual =
    await vi.importActual<typeof import("./sqliteReader")>("./sqliteReader");
  return { ...actual, getCachedFinykSqliteState: () => fakeCache.value };
});

vi.mock("./sqliteWriter/index.js", async () => {
  const actual = await vi.importActual<
    typeof import("./sqliteWriter/index.js")
  >("./sqliteWriter/index.js");
  return {
    ...actual,
    dualWriteFinykState: async (
      prev: FinykDualWriteState,
      next: FinykDualWriteState,
    ) => {
      written.push({ prev, next });
      return { status: "applied" };
    },
  };
});

import {
  persistFinykNormalizedToSqlite,
  type FinykBackup,
} from "./finykBackup";
import { diffFinykDualWriteOps } from "./sqliteWriter/diff";

const idArb = fc.constantFrom("a", "b", "c", "d", "e", "f");
const rowsArb = fc.array(
  fc.record({ id: idArb, v: fc.integer({ min: 0, max: 3 }) }),
  { maxLength: 6 },
);
const idListArb = fc.array(idArb, { maxLength: 6 });
const mapArb = fc.dictionary(idArb, fc.constantFrom("food", "cafe", "fuel"));
const notesArb = fc.dictionary(idArb, fc.constantFrom("кава", "  ", "таксі"));
const tagsArb = fc.dictionary(
  idArb,
  fc.array(fc.constantFrom("дім", "робота", ""), { maxLength: 2 }),
);

const cacheArb: fc.Arbitrary<SqliteFinykCache> = fc
  .record({
    budgets: rowsArb,
    subscriptions: rowsArb,
    manualExpenses: rowsArb,
    hiddenTransactions: idListArb,
    hiddenAccounts: idListArb,
    txCategories: mapArb,
    txNotes: notesArb,
    txTags: tagsArb,
    showBalance: fc.option(fc.boolean(), { nil: null }),
  })
  .map(
    (r) =>
      ({
        hiddenAccounts: [...new Set(r.hiddenAccounts)],
        hiddenTransactions: [...new Set(r.hiddenTransactions)],
        budgets: dedupe(r.budgets),
        subscriptions: dedupe(r.subscriptions),
        manualAssets: [],
        manualDebts: [],
        receivables: [],
        customCategories: [],
        manualExpenses: dedupe(r.manualExpenses),
        txCategories: r.txCategories,
        txSplits: {},
        txNotes: Object.fromEntries(
          Object.entries(r.txNotes).filter(([, n]) => n.trim() !== ""),
        ),
        txTags: Object.fromEntries(
          Object.entries(r.txTags)
            .map(([k, t]) => [k, t.filter(Boolean)] as const)
            .filter(([, t]) => t.length > 0),
        ),
        monoDebtLinkedTxIds: {},
        networthHistory: [],
        monthlyPlan: null,
        showBalance: r.showBalance,
        excludedStatTxIds: null,
        dismissedRecurring: null,
        merchantRules: null,
        refreshedAt: "2026-11-01T00:00:00.000Z",
      }) as unknown as SqliteFinykCache,
  );

function dedupe<T extends { id: string }>(rows: T[]): T[] {
  return [...new Map(rows.map((r) => [r.id, r])).values()];
}

const fileArb: fc.Arbitrary<FinykBackup> = fc.record(
  {
    budgets: rowsArb,
    manualExpenses: rowsArb,
    hiddenTxIds: idListArb,
    txCategories: mapArb,
    txNotes: notesArb,
    txTags: tagsArb,
  },
  { requiredKeys: [] },
);

beforeEach(() => {
  written.length = 0;
  fakeCache.value = null;
});

async function restore(
  cache: SqliteFinykCache,
  file: FinykBackup,
  mode: "merge" | "replace",
) {
  fakeCache.value = cache;
  written.length = 0;
  await persistFinykNormalizedToSqlite(file, mode);
  expect(written).toHaveLength(1);
  return written[0]!;
}

const keysOf = (s: FinykDualWriteState) => ({
  budgets: new Set(s.budgets.map((e) => e.id)),
  manualExpenses: new Set(s.manualExpenses.map((e) => e.id)),
  hidden: new Set(s.hiddenTransactions.map((e) => e.id)),
  cats: new Set(s.txCategories.map((e) => e.transactionId)),
  notes: new Set(s.txNotes.map((e) => e.transactionId)),
  tags: new Set(s.txTags.map((e) => e.transactionId)),
});

describe("відновлення бекапу: злиття і заміна", () => {
  it("злиття нічого не видаляє і не змінює наявних рядків", async () => {
    await fc.assert(
      fc.asyncProperty(cacheArb, fileArb, async (cache, file) => {
        const { prev, next } = await restore(cache, file, "merge");
        const ops = diffFinykDualWriteOps(prev, next);
        const before = keysOf(prev);
        for (const op of ops) {
          expect(op.kind.endsWith("-delete")).toBe(false);
          if (op.kind === "blob-upsert") {
            const table =
              op.table === "finyk_budgets"
                ? before.budgets
                : before.manualExpenses;
            expect(table.has(op.entry.id)).toBe(false);
          }
          if (op.kind === "tx-category-upsert")
            expect(before.cats.has(op.entry.transactionId)).toBe(false);
          if (op.kind === "tx-note-upsert")
            expect(before.notes.has(op.entry.transactionId)).toBe(false);
          if (op.kind === "tx-tags-upsert")
            expect(before.tags.has(op.entry.transactionId)).toBe(false);
          if (op.kind === "prefs-upsert")
            expect(op.prefs.showBalance).toBe(prev.prefs?.showBalance);
        }
      }),
      { numRuns: 150 },
    );
  });

  it("злиття не губить жодного рядка файлу з новим ключем", async () => {
    await fc.assert(
      fc.asyncProperty(cacheArb, fileArb, async (cache, file) => {
        const { next } = await restore(cache, file, "merge");
        const after = keysOf(next);
        for (const r of (file.budgets ?? []) as { id: string }[])
          expect(after.budgets.has(r.id)).toBe(true);
        for (const id of (file.hiddenTxIds ?? []) as string[])
          expect(after.hidden.has(id)).toBe(true);
        for (const id of Object.keys(file.txCategories ?? {}))
          expect(after.cats.has(id)).toBe(true);
      }),
      { numRuns: 150 },
    );
  });

  it("заміна: кожен зріз, що несе файл, дорівнює файлу; решта не змінюється", async () => {
    await fc.assert(
      fc.asyncProperty(cacheArb, fileArb, async (cache, file) => {
        const { prev, next } = await restore(cache, file, "replace");
        const before = keysOf(prev);
        const after = keysOf(next);
        const expectSlice = (
          carried: boolean,
          got: Set<string>,
          fromFile: string[],
          old: Set<string>,
        ) => expect(got).toEqual(carried ? new Set(fromFile) : old);
        expectSlice(
          file.budgets !== undefined,
          after.budgets,
          ((file.budgets ?? []) as { id: string }[]).map((r) => r.id),
          before.budgets,
        );
        expectSlice(
          file.hiddenTxIds !== undefined,
          after.hidden,
          (file.hiddenTxIds ?? []) as string[],
          before.hidden,
        );
        expectSlice(
          file.txNotes !== undefined,
          after.notes,
          Object.entries(file.txNotes ?? {})
            .filter(([, n]) => n.trim() !== "")
            .map(([k]) => k),
          before.notes,
        );
        expect(next.prefs?.showBalance).toBe(prev.prefs?.showBalance);
      }),
      { numRuns: 150 },
    );
  });

  it("холодний кеш: обидва режими відмовляють, нічого не пишучи", async () => {
    fakeCache.value = {
      ...(fc.sample(cacheArb, { numRuns: 1, seed: 1 })[0] as SqliteFinykCache),
      refreshedAt: null,
    };
    for (const mode of ["merge", "replace"] as const) {
      await expect(
        persistFinykNormalizedToSqlite({ budgets: [{ id: "x" }] }, mode),
      ).rejects.toThrow();
    }
    expect(written).toHaveLength(0);
  });
});
