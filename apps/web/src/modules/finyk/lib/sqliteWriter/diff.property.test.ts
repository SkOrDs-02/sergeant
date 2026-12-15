import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  EMPTY_FINYK_STATE,
  diffFinykDualWriteOps,
  type FinykDualWriteOp,
  type FinykDualWriteState,
  type FinykPrefsSnapshot,
} from "./diff";

// Independent model of what the SQLite tables hold: one map per table, keyed
// the way the primary key is. Applying the diff to the model of `prev` must
// give the model of `next`, otherwise the local base drifts from the UI.
type Model = Map<string, Map<string, string>>;

const BLOB_TABLES = [
  ["budgets", "finyk_budgets"],
  ["subscriptions", "finyk_subscriptions"],
  ["assets", "finyk_assets"],
  ["debts", "finyk_debts"],
  ["receivables", "finyk_receivables"],
  ["customCategories", "finyk_custom_categories"],
  ["manualExpenses", "finyk_manual_expenses"],
] as const;

function modelOf(s: FinykDualWriteState): Model {
  const m: Model = new Map();
  const put = (table: string, key: string, value: string) => {
    let t = m.get(table);
    if (!t) m.set(table, (t = new Map()));
    t.set(key, value);
  };
  for (const e of s.hiddenAccounts) put("finyk_hidden_accounts", e.id, "");
  for (const e of s.hiddenTransactions)
    put("finyk_hidden_transactions", e.id, "");
  for (const [field, table] of BLOB_TABLES)
    for (const e of s[field]) put(table, e.id, e.dataJson);
  for (const e of s.txCategories) put("cats", e.transactionId, e.categoryId);
  for (const e of s.txSplits) put("splits", e.transactionId, e.splitsJson);
  for (const e of s.txNotes) put("notes", e.transactionId, e.note);
  for (const e of s.txTags) put("tags", e.transactionId, e.tagsJson);
  for (const e of s.monoDebtLinks) put("links", e.transactionId, e.debtIdsJson);
  for (const e of s.networthHistory)
    put("networth", e.month, String(e.networth));
  if (s.prefs) put("prefs", "row", JSON.stringify(s.prefs));
  return m;
}

function applyOps(model: Model, ops: readonly FinykDualWriteOp[]): Model {
  const m: Model = new Map(
    [...model].map(([k, v]) => [k, new Map(v)] as const),
  );
  const t = (name: string) => {
    let x = m.get(name);
    if (!x) m.set(name, (x = new Map()));
    return x;
  };
  for (const op of ops) {
    switch (op.kind) {
      case "id-upsert":
        t(op.table).set(op.entry.id, "");
        break;
      case "id-delete":
        t(op.table).delete(op.id);
        break;
      case "blob-upsert":
        t(op.table).set(op.entry.id, op.entry.dataJson);
        break;
      case "blob-delete":
        t(op.table).delete(op.id);
        break;
      case "tx-category-upsert":
        t("cats").set(op.entry.transactionId, op.entry.categoryId);
        break;
      case "tx-category-delete":
        t("cats").delete(op.transactionId);
        break;
      case "tx-splits-upsert":
        t("splits").set(op.entry.transactionId, op.entry.splitsJson);
        break;
      case "tx-splits-delete":
        t("splits").delete(op.transactionId);
        break;
      case "tx-note-upsert":
        t("notes").set(op.entry.transactionId, op.entry.note);
        break;
      case "tx-note-delete":
        t("notes").delete(op.transactionId);
        break;
      case "tx-tags-upsert":
        t("tags").set(op.entry.transactionId, op.entry.tagsJson);
        break;
      case "tx-tags-delete":
        t("tags").delete(op.transactionId);
        break;
      case "mono-debt-link-upsert":
        t("links").set(op.entry.transactionId, op.entry.debtIdsJson);
        break;
      case "mono-debt-link-delete":
        t("links").delete(op.transactionId);
        break;
      case "networth-upsert":
        t("networth").set(op.entry.month, String(op.entry.networth));
        break;
      case "prefs-upsert":
        t("prefs").set("row", JSON.stringify(op.prefs));
        break;
    }
  }
  return m;
}

function opKey(op: FinykDualWriteOp): string {
  const table =
    "table" in op ? op.table : op.kind.replace(/-(upsert|delete)$/, "");
  if ("id" in op) return `${table}:${op.id}`;
  if ("transactionId" in op) return `${table}:${op.transactionId}`;
  if (op.kind === "prefs-upsert") return "prefs";
  const e = op.entry as {
    id?: string;
    transactionId?: string;
    month?: string;
  };
  return `${table}:${e.id ?? e.transactionId ?? e.month}`;
}

function plain(m: Model): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [table, rows] of m) {
    if (rows.size === 0) continue;
    out[table] = Object.fromEntries(
      [...rows].sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  }
  return out;
}

// Small key space so prev and next overlap a lot: upserts, edits and deletes
// of the same id all happen in one transition.
const keyArb = fc.constantFrom(..."abcdefghij".split(""));
const valArb = fc.constantFrom("1", "2", "3");

function uniqueBy<T>(arb: fc.Arbitrary<T>, key: (t: T) => string) {
  return fc.uniqueArray(arb, { selector: key, maxLength: 8 });
}

const prefsArb: fc.Arbitrary<FinykPrefsSnapshot | null> = fc.option(
  fc.record({
    monthlyPlanJson: fc.constantFrom("{}", '{"income":1}'),
    showBalance: fc.boolean(),
    excludedStatTxIdsJson: fc.constantFrom("[]", '["a"]'),
    dismissedRecurringJson: fc.constantFrom("[]", '["r"]'),
    prefsJson: fc.constantFrom('{"merchantRules":[]}', "{}"),
  }),
  { nil: null },
);

const blobArb = uniqueBy(
  fc.record({ id: keyArb, dataJson: valArb }),
  (e) => e.id,
);
const stateArb: fc.Arbitrary<FinykDualWriteState> = fc.record({
  hiddenAccounts: uniqueBy(fc.record({ id: keyArb }), (e) => e.id),
  hiddenTransactions: uniqueBy(fc.record({ id: keyArb }), (e) => e.id),
  budgets: blobArb,
  subscriptions: blobArb,
  assets: blobArb,
  debts: blobArb,
  receivables: blobArb,
  customCategories: blobArb,
  manualExpenses: blobArb,
  txCategories: uniqueBy(
    fc.record({ transactionId: keyArb, categoryId: valArb }),
    (e) => e.transactionId,
  ),
  txSplits: uniqueBy(
    fc.record({ transactionId: keyArb, splitsJson: valArb }),
    (e) => e.transactionId,
  ),
  txNotes: uniqueBy(
    fc.record({ transactionId: keyArb, note: valArb }),
    (e) => e.transactionId,
  ),
  txTags: uniqueBy(
    fc.record({ transactionId: keyArb, tagsJson: valArb }),
    (e) => e.transactionId,
  ),
  monoDebtLinks: uniqueBy(
    fc.record({ transactionId: keyArb, debtIdsJson: valArb }),
    (e) => e.transactionId,
  ),
  networthHistory: uniqueBy(
    fc.record({
      month: fc.constantFrom("2026-01", "2026-02", "2026-03"),
      networth: fc.integer({ min: -1_000_000, max: 1_000_000 }),
    }),
    (e) => e.month,
  ),
  prefs: prefsArb,
});

describe("diffFinykDualWriteOps: модель таблиць", () => {
  it("накладання діфу на модель prev дає модель next", () => {
    fc.assert(
      fc.property(stateArb, stateArb, (prev, next) => {
        const got = plain(
          applyOps(modelOf(prev), diffFinykDualWriteOps(prev, next)),
        );
        const want = modelOf(next);
        // Networth is append/replace-only: months missing from `next` stay.
        const wantNet = new Map(modelOf(prev).get("networth") ?? []);
        for (const [k, v] of want.get("networth") ?? []) wantNet.set(k, v);
        want.set("networth", wantNet);
        // `next.prefs === null` never deletes the row either.
        if (!next.prefs && prev.prefs) {
          want.set("prefs", new Map(modelOf(prev).get("prefs") ?? []));
        }
        expect(got).toEqual(plain(want));
      }),
    );
  });

  it("структурно рівні стани (різні обʼєкти) не дають жодної операції", () => {
    fc.assert(
      fc.property(stateArb, (s) => {
        const clone = structuredClone(s) as FinykDualWriteState;
        expect(diffFinykDualWriteOps(s, clone)).toEqual([]);
        expect(diffFinykDualWriteOps(s, s)).toEqual([]);
      }),
    );
  });

  it("кожен ключ таблиці зачеплено щонайбільше одним опом", () => {
    fc.assert(
      fc.property(stateArb, stateArb, (prev, next) => {
        const seen = new Set<string>();
        for (const op of diffFinykDualWriteOps(prev, next)) {
          const key = opKey(op);
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
      }),
    );
  });

  it("порядок операцій стабільний: не залежить від порядку рядків у вході", () => {
    fc.assert(
      fc.property(stateArb, stateArb, (prev, next) => {
        const reversed = Object.fromEntries(
          Object.entries(next).map(([k, v]) => [
            k,
            Array.isArray(v) ? [...v].reverse() : v,
          ]),
        ) as unknown as FinykDualWriteState;
        expect(diffFinykDualWriteOps(prev, reversed)).toEqual(
          diffFinykDualWriteOps(prev, next),
        );
      }),
    );
  });
});

function bigState(n: number, salt: string): FinykDualWriteState {
  const ids = Array.from({ length: n }, (_, i) => `id-${i}`);
  return {
    ...EMPTY_FINYK_STATE,
    hiddenTransactions: ids.map((id) => ({ id })),
    manualExpenses: ids.map((id, i) => ({
      id,
      dataJson: `{"amount":${i % 7 === 0 ? salt : "1"}}`,
    })),
    txCategories: ids.map((transactionId) => ({
      transactionId,
      categoryId: "food",
    })),
    txTags: ids.map((transactionId) => ({
      transactionId,
      tagsJson: '["x"]',
    })),
  };
}

describe("diffFinykDualWriteOps: обсяг", () => {
  it("10 тис. рядків на таблицю: лише змінені рядки, без надлінійного росту", () => {
    const time = (n: number) => {
      const prev = bigState(n, "1");
      const next = bigState(n, "2");
      const t0 = performance.now();
      const ops = diffFinykDualWriteOps(prev, next);
      const ms = performance.now() - t0;
      expect(ops).toHaveLength(Math.ceil(n / 7));
      expect(ops.every((op) => op.kind === "blob-upsert")).toBe(true);
      return ms;
    };
    // Best of three damps GC and JIT noise on a shared CI runner.
    const best = (n: number) => Math.min(time(n), time(n), time(n));
    const small = best(2_500);
    const big = best(10_000);
    // Map + sort is n log n (about 4.6x for 4n); quadratic would be 16x.
    expect(big).toBeLessThan(Math.max(small, 5) * 12);
    expect(big).toBeLessThan(2_000);
  });

  it("видалення всіх 10 тис. рядків дає рівно по одному delete на рядок", () => {
    const prev = bigState(10_000, "1");
    const ops = diffFinykDualWriteOps(prev, EMPTY_FINYK_STATE);
    expect(ops).toHaveLength(40_000);
    expect(new Set(ops.map((o) => o.kind))).toEqual(
      new Set([
        "id-delete",
        "blob-delete",
        "tx-category-delete",
        "tx-tags-delete",
      ]),
    );
  });
});
