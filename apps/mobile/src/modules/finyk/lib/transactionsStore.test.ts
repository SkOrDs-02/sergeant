import { act, renderHook } from "@testing-library/react-native";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { FINYK_STORAGE_KEYS } from "@sergeant/finyk-domain";

import { _getMMKVInstance, safeWriteLS } from "@/lib/storage";
import {
  __resetFinykSqliteReadGateForTests,
  notifyFinykSqliteCacheRefresh,
} from "./sqliteReadGate";
import { clearFinykSqliteCache, refreshFinykSqliteState } from "./sqliteReader";
import { triggerFinykDualWrite } from "./sqliteWriter";
import { diffFinykDualWriteOps } from "./sqliteWriter/diff";
import { useFinykTransactionsStore } from "./transactionsStore";

jest.mock("@sergeant/api-client/react", () => ({
  useUser: () => ({ data: { user: { id: "fixture-user" } } }),
}));

jest.mock("./sqliteWriter", () => ({
  triggerFinykDualWrite: jest.fn(),
}));

const expense = {
  id: "expense-1",
  date: "2026-12-31",
  description: "Coffee",
  amount: 75,
  category: "🍴 їжа" as const,
};
const splits = [{ categoryId: "food", amount: 34 }];

async function warmSqliteCache(userId = "fixture-user") {
  const rows: Record<string, object[]> = {
    finyk_manual_expenses: [
      { id: expense.id, data_json: JSON.stringify(expense) },
    ],
    finyk_hidden_transactions: [{ transaction_id: "hidden" }],
    finyk_tx_categories: [
      { transaction_id: "categorized", category_id: "food" },
    ],
    finyk_tx_splits: [
      { transaction_id: "split", splits_json: JSON.stringify(splits) },
    ],
  };
  const client = {
    async all<T>(sql: string) {
      const table = /FROM\s+([a-z_]+)/.exec(sql)?.[1];
      if (!table) throw new Error("Fixture query must select from a table");
      return (rows[table] ?? []) as T[];
    },
  } as SqliteMigrationClient;
  await refreshFinykSqliteState(client, userId);
}

const writer = jest.mocked(triggerFinykDualWrite);

function persistedOps() {
  return writer.mock.calls.flatMap(([prev, next]) =>
    diffFinykDualWriteOps(prev, next),
  );
}

beforeEach(() => {
  _getMMKVInstance().clearAll();
  clearFinykSqliteCache();
  __resetFinykSqliteReadGateForTests();
  writer.mockClear();
});

it("uses the legacy snapshot while the current user's SQLite cache is cold", async () => {
  const legacy = { ...expense, id: "legacy" };
  safeWriteLS(FINYK_STORAGE_KEYS.transactions, [legacy]);
  await warmSqliteCache("previous-user");

  const { result } = renderHook(() => useFinykTransactionsStore());
  expect(result.current.manualExpenses).toEqual([legacy]);
  expect(result.current.hiddenTxIds).toEqual([]);

  const updatedLegacy = { ...legacy, id: "updated-legacy" };
  safeWriteLS(FINYK_STORAGE_KEYS.transactions, [updatedLegacy]);
  act(() => result.current.refresh());
  expect(result.current.manualExpenses).toEqual([updatedLegacy]);

  await warmSqliteCache();
  act(notifyFinykSqliteCacheRefresh);
  expect(result.current.manualExpenses).toEqual([expense]);
});

it("mounts and refreshes from warm SQLite when the old manual snapshot is stale", async () => {
  safeWriteLS(FINYK_STORAGE_KEYS.transactions, [{ ...expense, id: "legacy" }]);
  await warmSqliteCache();

  const { result } = renderHook(() => useFinykTransactionsStore());
  expect(result.current.manualExpenses).toEqual([expense]);
  expect(result.current.hiddenTxIds).toEqual(["hidden"]);
  expect(result.current.txCategories).toEqual({ categorized: "food" });
  expect(result.current.txSplits).toEqual({ split: splits });

  act(() => result.current.refresh());
  expect(result.current.manualExpenses).toEqual([expense]);
  expect(result.current.hiddenTxIds).toEqual(["hidden"]);
  expect(result.current.txCategories).toEqual({ categorized: "food" });
  expect(result.current.txSplits).toEqual({ split: splits });
});

it("persists two same-turn additions, an edit and a deletion from the latest rows", async () => {
  const { result } = renderHook(() => useFinykTransactionsStore());
  await warmSqliteCache();
  act(notifyFinykSqliteCacheRefresh);
  expect(result.current.manualExpenses).toEqual([expense]);

  const edited = { ...expense, amount: 95 };
  const first = { ...expense, id: "first" };
  const second = { ...expense, id: "second" };
  act(() => {
    result.current.updateManualExpense(expense.id, edited);
    result.current.addManualExpense(first);
    result.current.addManualExpense(second);
    result.current.refresh();
  });
  expect(result.current.manualExpenses).toEqual([second, first, edited]);

  act(() => result.current.removeManualExpense(edited.id));
  expect(result.current.manualExpenses).toEqual([second, first]);
  expect(persistedOps()).toEqual([
    ...[edited, first, second].map((record) => ({
      kind: "blob-upsert",
      table: "finyk_manual_expenses",
      entry: { id: record.id, dataJson: JSON.stringify(record) },
    })),
    { kind: "blob-delete", table: "finyk_manual_expenses", id: edited.id },
  ]);
});

it("persists clears for the hidden flag, category override and split rows", async () => {
  const { result } = renderHook(() => useFinykTransactionsStore());
  await warmSqliteCache();
  act(notifyFinykSqliteCacheRefresh);

  act(() => {
    result.current.unhideTx("hidden");
    result.current.overrideCategory("categorized", null);
    result.current.setSplitTx("split", []);
  });
  expect(result.current.hiddenTxIds).toEqual([]);
  expect(result.current.txCategories).toEqual({});
  expect(result.current.txSplits).toEqual({});
  expect(persistedOps()).toEqual([
    { kind: "id-delete", table: "finyk_hidden_transactions", id: "hidden" },
    { kind: "tx-category-delete", transactionId: "categorized" },
    { kind: "tx-splits-delete", transactionId: "split" },
  ]);
});
