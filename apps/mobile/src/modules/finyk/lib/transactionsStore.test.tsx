// Status: Active.
import { act, renderHook } from "@testing-library/react-native";
import type { Transaction } from "@sergeant/finyk-domain/domain";
import { STORAGE_KEYS } from "@sergeant/shared";
import { _getMMKVInstance, safeWriteLS } from "@/lib/storage";
import {
  clearFinykSqliteCache,
  getCachedFinykSqliteState,
} from "./sqliteReader";
import { notifyFinykSqliteCacheRefresh } from "./sqliteReadGate";
import { triggerFinykDualWrite } from "./sqliteWriter";
import { diffFinykDualWriteOps } from "./sqliteWriter/diff";
import {
  useFinykBankTransactionCache,
  useFinykTransactionsStore,
  useFinykTxFilters,
} from "./transactionsStore";

jest.mock("@sergeant/api-client/react", () => ({
  useUser: () => ({ data: undefined }),
}));
jest.mock("./sqliteWriter", () => ({ triggerFinykDualWrite: jest.fn() }));

const trigger = jest.mocked(triggerFinykDualWrite);
const existing = {
  id: "existing",
  date: "2026-12-27",
  description: "Кава",
  amount: 90,
  category: "🍴 їжа" as const,
};

beforeEach(() => {
  trigger.mockClear();
  clearFinykSqliteCache();
  _getMMKVInstance().clearAll();
});

it("shows already warm SQLite state on mount and keeps it during refresh", () => {
  safeWriteLS(STORAGE_KEYS.FINYK_MANUAL_EXPENSES, [
    { ...existing, amount: 50 },
  ]);
  Object.assign(getCachedFinykSqliteState(), {
    refreshedAt: "2026-12-27T09:00:00Z",
    manualExpenses: [existing],
    hiddenTransactions: ["hidden"],
    txCategories: { tx: "food" },
    txSplits: { tx: [{ categoryId: "food", amount: 9000 }] },
  });
  const { result } = renderHook(useFinykTransactionsStore);
  const expected = {
    manualExpenses: [existing],
    hiddenTxIds: ["hidden"],
    txCategories: { tx: "food" },
    txSplits: { tx: [{ categoryId: "food", amount: 9000 }] },
  };
  expect(result.current).toMatchObject(expected);
  act(() => result.current.refresh());
  expect(result.current).toMatchObject(expected);
});

it("updates and removes a restored expense using SQLite rather than retired MMKV", () => {
  const { result } = renderHook(useFinykTransactionsStore);
  Object.assign(getCachedFinykSqliteState(), {
    refreshedAt: "2026-12-27T09:00:00Z",
    manualExpenses: [existing],
  });
  act(() => notifyFinykSqliteCacheRefresh());
  expect(result.current.manualExpenses).toEqual([existing]);

  act(() => {
    result.current.updateManualExpense(existing.id, {
      ...existing,
      amount: 100,
    });
    result.current.removeManualExpense(existing.id);
  });
  const ops = trigger.mock.calls.flatMap(([prev, next]) =>
    diffFinykDualWriteOps(prev, next),
  );
  expect(ops).toEqual([
    {
      kind: "blob-upsert",
      table: "finyk_manual_expenses",
      entry: {
        id: existing.id,
        dataJson: JSON.stringify({ ...existing, amount: 100 }),
      },
    },
    { kind: "blob-delete", table: "finyk_manual_expenses", id: existing.id },
  ]);
  expect(result.current.manualExpenses).toEqual([]);
});

it("uses preceding optimistic writes in the same batch without a SQLite refresh", () => {
  const { result } = renderHook(useFinykTransactionsStore);
  act(() => {
    result.current.addManualExpense(existing);
    result.current.addManualExpense({ ...existing, id: "other", amount: 25 });
    result.current.hideTx("one");
    result.current.hideTx("two");
    result.current.unhideTx("one");
    result.current.overrideCategory("one", "food");
    result.current.overrideCategory("two", "transport");
    result.current.overrideCategory("one", null);
    result.current.setSplitTx("one", [{ categoryId: "food", amount: 2500 }]);
    result.current.setSplitTx("two", [
      { categoryId: "transport", amount: 3000 },
    ]);
    result.current.setSplitTx("one", []);
    result.current.refresh();
  });
  expect(result.current).toMatchObject({
    manualExpenses: [{ ...existing, id: "other", amount: 25 }, existing],
    hiddenTxIds: ["two"],
    txCategories: { two: "transport" },
    txSplits: { two: [{ categoryId: "transport", amount: 3000 }] },
  });
});

it("re-reads legacy storage while cold and switches to SQLite after its notification", () => {
  const { result } = renderHook(useFinykTransactionsStore);
  expect(result.current.manualExpenses).toEqual([]);
  safeWriteLS(STORAGE_KEYS.FINYK_MANUAL_EXPENSES, [existing]);
  act(() => result.current.refresh());
  expect(result.current.manualExpenses).toEqual([existing]);

  const updated = { ...existing, amount: 200 };
  Object.assign(getCachedFinykSqliteState(), {
    refreshedAt: "2026-12-27T09:00:00Z",
    manualExpenses: [updated],
    txCategories: { valid: "food", old: undefined },
    txSplits: { valid: [{ categoryId: "food", amount: 3000 }], old: undefined },
    customCategories: [{ id: "without-label" }],
  });
  act(() => notifyFinykSqliteCacheRefresh());
  expect(result.current).toMatchObject({
    manualExpenses: [updated],
    txCategories: { valid: "food" },
    txSplits: { valid: [{ categoryId: "food", amount: 3000 }] },
    customCategories: [{ id: "without-label", label: "" }],
  });
  expect(result.current.txCategories).not.toHaveProperty("old");
  expect(result.current.txSplits).not.toHaveProperty("old");
});

it("loads last-good bank transactions when the current cache is empty", () => {
  const transaction: Transaction = {
    id: "bank-expense",
    amount: -9000,
    date: "2026-12-27",
    categoryId: "food",
    type: "expense",
    source: "mono",
    time: 0,
    description: "Кава",
    mcc: 5812,
    accountId: "card",
    manual: false,
    _source: "mono",
    _accountId: "card",
    _manual: false,
  };
  safeWriteLS(STORAGE_KEYS.FINYK_TX_CACHE, { txs: [], timestamp: 12 });
  safeWriteLS(STORAGE_KEYS.FINYK_TX_CACHE_LAST_GOOD, [transaction]);
  const { result } = renderHook(useFinykBankTransactionCache);
  expect(result.current).toEqual([transaction]);
  const transactions = renderHook(useFinykTransactionsStore);
  expect(transactions.result.current.realTx).toEqual([transaction]);
});

it("restores transaction filters across mounts and clears them", () => {
  const range = { startMs: 100, endMs: 200 };
  const { result } = renderHook(() => useFinykTxFilters());
  act(() => {
    result.current.setFilter("expense");
    result.current.setAccountIds(["card"]);
    result.current.setRange(range);
  });
  expect(renderHook(() => useFinykTxFilters()).result.current.filters).toEqual({
    filter: "expense",
    accountIds: ["card"],
    range,
  });
  act(() => result.current.clearAll());
  expect(result.current.filters).toEqual({
    filter: "all",
    accountIds: [],
    range: { startMs: null, endMs: null },
  });
});
