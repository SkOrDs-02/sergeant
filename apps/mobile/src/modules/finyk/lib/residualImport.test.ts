// Status: Active.
import Database from "better-sqlite3";
import { STORAGE_KEYS } from "@sergeant/shared";
import { _getMMKVInstance, safeReadLS, safeWriteLS } from "@/lib/storage";
import { migrateFinyk, type SqliteMigrationClient } from "./clientMigrate";
import { importFinykResidualFromMmkv } from "./residualImport";
import { clearFinykSqliteCache, refreshFinykSqliteState } from "./sqliteReader";

jest.mock("@/core/syncEngine/enqueueOutboxUpsert", () => ({
  enqueueOutboxUpsert: jest.fn().mockResolvedValue(undefined),
}));

const USER_ID = "finyk-residual-test";
const EXPENSES_KEY = STORAGE_KEYS.FINYK_MANUAL_EXPENSES;

describe("importFinykResidualFromMmkv", () => {
  let db: ReturnType<typeof Database>;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = {
      exec: (sql) => {
        db.exec(sql);
      },
      run: (sql, params = []) => {
        db.prepare(sql).run(...params);
      },
      all: <R extends Record<string, unknown>>(
        sql: string,
        params: readonly unknown[] = [],
      ) => db.prepare(sql).all(...params) as R[],
    };
    await migrateFinyk(client);
    _getMMKVInstance().clearAll();
  });

  afterEach(() => {
    db.close();
    _getMMKVInstance().clearAll();
    clearFinykSqliteCache();
  });

  it("restores legacy settings and financial records through the SQLite read path", async () => {
    const budget = { id: "food-budget", limit: 1500 };
    const subscription = { id: "learning", monthlyCost: 100 };
    const asset = { id: "deposit", balance: 5000 };
    const debt = { id: "loan", amount: 950 };
    const receivable = { id: "friend", amount: 125 };
    const category = { id: "sport", name: "Спорт" };
    const splits = [{ categoryId: "sport", amount: 1000 }];
    const networthHistory = [{ month: "2026-12", networth: 4175 }];
    const monthlyPlan = { "2026-12": { plannedIncome: 2500 } };
    const legacy = [
      [STORAGE_KEYS.FINYK_HIDDEN, ["quiet-account"]],
      [STORAGE_KEYS.FINYK_HIDDEN_TXS, ["hidden-transaction"]],
      [STORAGE_KEYS.FINYK_BUDGETS, [budget]],
      [STORAGE_KEYS.FINYK_SUBS, [subscription]],
      [STORAGE_KEYS.FINYK_ASSETS, [asset]],
      [STORAGE_KEYS.FINYK_DEBTS, [debt]],
      [STORAGE_KEYS.FINYK_RECV, [receivable]],
      [STORAGE_KEYS.FINYK_CUSTOM_CATS, [category]],
      [STORAGE_KEYS.FINYK_TX_CATS, { "bank-transaction": "sport" }],
      [STORAGE_KEYS.FINYK_TX_SPLITS, { "bank-transaction": splits }],
      [STORAGE_KEYS.FINYK_MONO_DEBT_LINKED, { "bank-repayment": [debt.id] }],
      [STORAGE_KEYS.FINYK_NETWORTH_HISTORY, networthHistory],
      [STORAGE_KEYS.FINYK_MONTHLY_PLAN, monthlyPlan],
      [STORAGE_KEYS.FINYK_SHOW_BALANCE, { unexpected: true }],
    ] as const;
    for (const [key, value] of legacy) safeWriteLS(key, value);

    await expect(importFinykResidualFromMmkv(client, USER_ID)).resolves.toEqual(
      {
        imported: true,
        cleaned: true,
      },
    );
    await expect(
      refreshFinykSqliteState(client, USER_ID),
    ).resolves.toMatchObject({
      hiddenAccounts: ["quiet-account"],
      hiddenTransactions: ["hidden-transaction"],
      budgets: [budget],
      subscriptions: [subscription],
      manualAssets: [asset],
      manualDebts: [debt],
      receivables: [receivable],
      customCategories: [category],
      txCategories: { "bank-transaction": "sport" },
      txSplits: { "bank-transaction": splits },
      monoDebtLinkedTxIds: { "bank-repayment": [debt.id] },
      networthHistory,
      monthlyPlan,
      showBalance: true,
    });
    for (const [key] of legacy) expect(safeReadLS(key)).toBeNull();
  });

  it("reports no import and keeps the source when every SQLite write fails", async () => {
    const expense = { id: "legacy-expense", amount: 175 };
    safeWriteLS(EXPENSES_KEY, [expense]);
    const failingClient: SqliteMigrationClient = {
      ...client,
      run() {
        throw new Error("temporary test write failure");
      },
    };

    await expect(
      importFinykResidualFromMmkv(failingClient, USER_ID),
    ).resolves.toEqual({ imported: false, cleaned: false });
    expect(safeReadLS(EXPENSES_KEY)).toEqual([expense]);
    expect(db.prepare("SELECT id FROM finyk_manual_expenses").all()).toEqual(
      [],
    );
  });

  it("keeps legacy entries through a partial SQLite write and imports them on retry", async () => {
    const importedExpense = { id: "first-expense", amount: 200 };
    const blockedExpense = { id: "blocked-expense", amount: 375 };
    const original = [importedExpense, blockedExpense];
    safeWriteLS(EXPENSES_KEY, original);
    safeWriteLS(STORAGE_KEYS.FINYK_SHOW_BALANCE, false);
    db.exec(`
      CREATE TRIGGER reject_legacy_expense
      BEFORE INSERT ON finyk_manual_expenses
      WHEN NEW.id = 'blocked-expense'
      BEGIN
        SELECT RAISE(ABORT, 'temporary test write failure');
      END;
    `);
    const expenses = db.prepare(
      "SELECT id, data_json FROM finyk_manual_expenses WHERE user_id = ? ORDER BY id",
    );

    await expect(importFinykResidualFromMmkv(client, USER_ID)).resolves.toEqual(
      {
        imported: true,
        cleaned: false,
      },
    );
    expect(expenses.all(USER_ID)).toEqual([
      { id: importedExpense.id, data_json: JSON.stringify(importedExpense) },
    ]);
    expect(safeReadLS(EXPENSES_KEY)).toEqual(original);
    expect(safeReadLS(STORAGE_KEYS.FINYK_SHOW_BALANCE)).toBe(false);

    const edited = { ...importedExpense, amount: 250 };
    db.prepare(
      "UPDATE finyk_manual_expenses SET data_json = ?, updated_at = ? WHERE user_id = ? AND id = ?",
    ).run(
      JSON.stringify(edited),
      "2026-12-26T12:00:00.000Z",
      USER_ID,
      edited.id,
    );
    db.exec("DROP TRIGGER reject_legacy_expense");

    await expect(importFinykResidualFromMmkv(client, USER_ID)).resolves.toEqual(
      {
        imported: true,
        cleaned: true,
      },
    );
    expect(expenses.all(USER_ID)).toEqual([
      { id: blockedExpense.id, data_json: JSON.stringify(blockedExpense) },
      { id: edited.id, data_json: JSON.stringify(edited) },
    ]);
    expect(safeReadLS(EXPENSES_KEY)).toBeNull();
    expect(safeReadLS(STORAGE_KEYS.FINYK_SHOW_BALANCE)).toBeNull();
    await expect(importFinykResidualFromMmkv(client, USER_ID)).resolves.toEqual(
      {
        imported: false,
        cleaned: false,
      },
    );
  });
});
