/** Status: Active — SQLite verification for mobile Finyk backup restore. */
import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { normalizeFinykBackup } from "@sergeant/finyk-domain/backup";
import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import { migrateFinyk } from "../clientMigrate";
import {
  persistFinykNormalizedToStorage,
  readFinykBackupFromCache,
} from "../finykBackup";
import {
  clearFinykSqliteCache,
  getCachedFinykSqliteState,
  refreshFinykSqliteState,
} from "../sqliteReader";
import {
  __clearFinykDualWriteContextForTests,
  registerFinykDualWriteContext,
} from "../sqliteWriter";

const userId = "finyk-backup-user";
const seededAt = "2026-12-28T07:00:00.000Z";
const importedAt = "2026-12-28T08:00:00.000Z";
const legacyPlan = normalizeFinykBackup({
  version: 1,
  monthlyPlan: { income: 1000 },
});

function sqliteClient(db: ReturnType<typeof Database>): SqliteMigrationClient {
  return {
    exec(sql) {
      db.exec(sql);
    },
    run(sql, params) {
      db.prepare(sql).run(...(params ?? []));
    },
    all<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): R[] {
      return db.prepare(sql).all(...(params ?? [])) as R[];
    },
  };
}

describe("mobile Finyk backup SQLite restore", () => {
  let db: ReturnType<typeof Database>;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = sqliteClient(db);
    await migrateFinyk(client);
    await migrateRoutine(client);
    await client.run(
      `INSERT INTO finyk_prefs (user_id, monthly_plan_json, show_balance,
         excluded_stat_tx_ids_json, dismissed_recurring_json, created_at, updated_at)
       VALUES (?, '{"income":2000}', 0, '["tx-old"]', '["rec-old"]', ?, ?)`,
      [userId, seededAt, seededAt],
    );
  });

  afterEach(() => {
    __clearFinykDualWriteContextForTests();
    clearFinykSqliteCache();
    db.close();
  });

  function register(
    getMigrationClient: () => Promise<SqliteMigrationClient | null> = async () =>
      client,
    at = importedAt,
  ) {
    registerFinykDualWriteContext({
      getUserId: () => userId,
      getMigrationClient,
      getNow: () => at,
      logger: () => {},
    });
  }

  it("leaves preferences omitted from a legacy monthly plan untouched", async () => {
    let rowWritten!: () => void;
    const written = new Promise<void>((resolve) => {
      rowWritten = resolve;
    });
    register(async () => ({
      ...client,
      async run(sql, params) {
        await client.run(sql, params);
        if (sql.includes("INSERT INTO finyk_prefs")) rowWritten();
      },
    }));

    await Promise.all([persistFinykNormalizedToStorage(legacyPlan), written]);
    const state = await refreshFinykSqliteState(client, userId);
    expect(state).toMatchObject({
      monthlyPlan: { income: 1000 },
      showBalance: false,
      excludedStatTxIds: ["tx-old"],
      dismissedRecurring: ["rec-old"],
    });
    expect(readFinykBackupFromCache().excludedStatTxIds).toEqual(["tx-old"]);
  });

  it.each([
    {
      slice: "excluded transaction IDs",
      input: { excludedStatTxIds: ["tx-from-backup"] },
      storedPlan: "{}",
      storedExcluded: '["tx-from-backup"]',
      exportedPlan: {},
      exportedExcluded: ["tx-from-backup"],
    },
    {
      slice: "a zero monthly plan",
      input: { monthlyPlan: { expense: 0 } },
      storedPlan: '{"expense":0}',
      storedExcluded: "[]",
      exportedPlan: { expense: 0 },
      exportedExcluded: [],
    },
  ])(
    "creates absent prefs when a backup carries $slice",
    async ({
      input,
      storedPlan,
      storedExcluded,
      exportedPlan,
      exportedExcluded,
    }) => {
      const freshUserId = "finyk-backup-fresh-user";
      const prefs = db.prepare(
        `SELECT monthly_plan_json, show_balance, excluded_stat_tx_ids_json,
              dismissed_recurring_json
       FROM finyk_prefs WHERE user_id = ?`,
      );
      expect(prefs.get(freshUserId)).toBeUndefined();
      registerFinykDualWriteContext({
        getUserId: () => freshUserId,
        getMigrationClient: async () => client,
        getNow: () => importedAt,
        logger: () => {},
      });

      await persistFinykNormalizedToStorage(
        normalizeFinykBackup({ version: 2, ...input }),
      );

      expect(prefs.get(freshUserId)).toEqual({
        monthly_plan_json: storedPlan,
        show_balance: 1,
        excluded_stat_tx_ids_json: storedExcluded,
        dismissed_recurring_json: "[]",
      });
      const exported = readFinykBackupFromCache();
      expect(exported.monthlyPlan).toEqual(exportedPlan);
      expect(exported.excludedStatTxIds).toEqual(exportedExcluded);
      expect(exported.dismissedRecurring).toEqual([]);
    },
  );

  it("waits for SQLite and rejects the restore if the database is unavailable", async () => {
    let release!: (value: SqliteMigrationClient | null) => void;
    const ready = new Promise<SqliteMigrationClient | null>((resolve) => {
      release = resolve;
    });
    register(() => ready);
    let completed = false;
    const restore = Promise.resolve(
      persistFinykNormalizedToStorage(legacyPlan),
    ).then(() => {
      completed = true;
    });

    try {
      await Promise.resolve();
      expect(completed).toBe(false);
      release(null);
      await expect(restore).rejects.toThrow(/сховище/i);
    } finally {
      release(null);
      await restore.catch(() => {});
    }
  });

  it("restores explicitly supplied excluded ids and exports their cleared state", async () => {
    register();
    await persistFinykNormalizedToStorage(
      normalizeFinykBackup({ version: 1, excludedStatTxIds: ["tx-new"] }),
    );
    await refreshFinykSqliteState(client, userId);
    expect(readFinykBackupFromCache().excludedStatTxIds).toEqual(["tx-new"]);

    register(async () => client, "2026-12-28T08:01:00.000Z");
    await persistFinykNormalizedToStorage(
      normalizeFinykBackup({ version: 1, excludedStatTxIds: [] }),
    );
    const state = await refreshFinykSqliteState(client, userId);
    expect(state).toMatchObject({
      monthlyPlan: { income: 2000 },
      showBalance: false,
      excludedStatTxIds: [],
      dismissedRecurring: ["rec-old"],
    });
    expect(readFinykBackupFromCache().excludedStatTxIds).toEqual([]);
  });

  it("exports restored Finyk rows immediately after SQLite restore", async () => {
    register();
    await refreshFinykSqliteState(client, userId);
    expect(readFinykBackupFromCache()).toMatchObject({
      monthlyPlan: { income: 2000 },
      excludedStatTxIds: ["tx-old"],
      budgets: [],
    });

    await persistFinykNormalizedToStorage(
      normalizeFinykBackup({
        version: 1,
        monthlyPlan: { income: 1000 },
        excludedStatTxIds: ["tx-new"],
        budgets: [{ id: "b-restored", limit: 500 }],
      }),
    );

    const prefs = db
      .prepare(
        "SELECT monthly_plan_json, excluded_stat_tx_ids_json FROM finyk_prefs WHERE user_id = ?",
      )
      .get(userId);
    expect(prefs).toEqual({
      monthly_plan_json: '{"income":1000}',
      excluded_stat_tx_ids_json: '["tx-new"]',
    });
    expect(
      db.prepare("SELECT id FROM finyk_budgets WHERE deleted_at IS NULL").all(),
    ).toEqual([{ id: "b-restored" }]);
    expect(readFinykBackupFromCache()).toMatchObject({
      monthlyPlan: { income: 1000 },
      excludedStatTxIds: ["tx-new"],
      budgets: [{ id: "b-restored", limit: 500 }],
    });
  });

  it("round-trips transaction settings and net worth through SQLite and the immediate backup", async () => {
    register();
    await persistFinykNormalizedToStorage(
      normalizeFinykBackup({
        version: 2,
        hiddenAccounts: ["account-hidden"],
        hiddenTxIds: ["tx-hidden"],
        txCategories: { "tx-visible": "food", "tx-empty-category": "" },
        txSplits: {
          "tx-visible": [
            { categoryId: "food", amount: 85 },
            { categoryId: "transport", amount: 15 },
            { categoryId: "other", amount: -5 },
          ],
        },
        monoDebtLinkedTxIds: {
          "tx-visible": ["debt-aa", "", null],
          "tx-invalid-link": "debt-bb",
          "tx-empty-link": [""],
        },
        networthHistory: [
          { month: "2026-11", networth: -1200 },
          { month: "invalid-month", networth: 300 },
        ],
        monthlyPlan: { expense: 750 },
        dismissedRecurring: ["rec-new"],
      }),
    );

    expect(
      db
        .prepare(
          "SELECT account_id FROM finyk_hidden_accounts WHERE user_id = ? AND deleted_at IS NULL",
        )
        .all(userId),
    ).toEqual([{ account_id: "account-hidden" }]);
    expect(
      db
        .prepare(
          "SELECT transaction_id FROM finyk_hidden_transactions WHERE user_id = ? AND deleted_at IS NULL",
        )
        .all(userId),
    ).toEqual([{ transaction_id: "tx-hidden" }]);
    expect(
      db
        .prepare(
          "SELECT transaction_id, category_id FROM finyk_tx_categories WHERE user_id = ? AND deleted_at IS NULL",
        )
        .all(userId),
    ).toEqual([{ transaction_id: "tx-visible", category_id: "food" }]);
    expect(
      db
        .prepare(
          "SELECT transaction_id, splits_json FROM finyk_tx_splits WHERE user_id = ? AND deleted_at IS NULL",
        )
        .all(userId),
    ).toEqual([
      {
        transaction_id: "tx-visible",
        splits_json:
          '[{"categoryId":"food","amount":85},{"categoryId":"transport","amount":15}]',
      },
    ]);
    expect(
      db
        .prepare(
          "SELECT transaction_id, debt_ids_json FROM finyk_mono_debt_links WHERE user_id = ? AND deleted_at IS NULL",
        )
        .all(userId),
    ).toEqual([{ transaction_id: "tx-visible", debt_ids_json: '["debt-aa"]' }]);
    expect(
      db
        .prepare(
          "SELECT month, networth FROM finyk_networth_history WHERE user_id = ? AND deleted_at IS NULL",
        )
        .all(userId),
    ).toEqual([{ month: "2026-11", networth: -1200 }]);
    expect(
      db
        .prepare(
          "SELECT monthly_plan_json, excluded_stat_tx_ids_json, dismissed_recurring_json, show_balance FROM finyk_prefs WHERE user_id = ?",
        )
        .get(userId),
    ).toEqual({
      monthly_plan_json: '{"expense":750}',
      excluded_stat_tx_ids_json: '["tx-old"]',
      dismissed_recurring_json: '["rec-new"]',
      show_balance: 0,
    });

    expect(readFinykBackupFromCache()).toMatchObject({
      hiddenAccounts: ["account-hidden"],
      hiddenTxIds: ["tx-hidden"],
      txCategories: { "tx-visible": "food" },
      txSplits: {
        "tx-visible": [
          { categoryId: "food", amount: 85 },
          { categoryId: "transport", amount: 15 },
        ],
      },
      monoDebtLinkedTxIds: { "tx-visible": ["debt-aa"] },
      networthHistory: [{ month: "2026-11", networth: -1200 }],
      monthlyPlan: { expense: 750 },
      dismissedRecurring: ["rec-new"],
      excludedStatTxIds: ["tx-old"],
    });
  });

  it("blocks stale export after a readback error until SQLite is read again", async () => {
    await refreshFinykSqliteState(client, userId);
    register(async () => ({
      ...client,
      all<R extends Record<string, unknown>>(
        sql: string,
        params?: readonly unknown[],
      ) {
        if (sql.includes("FROM finyk_hidden_accounts")) {
          throw new Error("restore readback failed");
        }
        return client.all<R>(sql, params);
      },
    }));

    await expect(persistFinykNormalizedToStorage(legacyPlan)).rejects.toThrow(
      /не вдалося оновити/i,
    );
    expect(
      db
        .prepare("SELECT monthly_plan_json FROM finyk_prefs WHERE user_id = ?")
        .get(userId),
    ).toEqual({
      monthly_plan_json: '{"income":1000}',
    });
    expect(() => readFinykBackupFromCache()).toThrow(/завантажуються/i);

    await refreshFinykSqliteState(client, userId);
    expect(readFinykBackupFromCache().monthlyPlan).toEqual({ income: 1000 });
  });

  it("does not publish the previous account's restore after switching accounts", async () => {
    const previousCache = await refreshFinykSqliteState(client, userId);
    let readbackStarted!: () => void;
    const reading = new Promise<void>((resolve) => {
      readbackStarted = resolve;
    });
    let finishReadback!: () => void;
    const waiting = new Promise<void>((resolve) => {
      finishReadback = resolve;
    });
    let activeUserId = userId;
    registerFinykDualWriteContext({
      getUserId: () => activeUserId,
      getMigrationClient: async () => ({
        ...client,
        async all<R extends Record<string, unknown>>(
          sql: string,
          params?: readonly unknown[],
        ) {
          if (sql.includes("FROM finyk_hidden_accounts")) {
            readbackStarted();
            await waiting;
          }
          return client.all<R>(sql, params);
        },
      }),
      getNow: () => importedAt,
      logger: () => {},
    });

    const restore = persistFinykNormalizedToStorage(legacyPlan);
    await reading;
    activeUserId = "another-user";
    finishReadback();
    await expect(restore).rejects.toThrow(/не вдалося оновити/i);
    expect(getCachedFinykSqliteState()).toBe(previousCache);
    expect(() => readFinykBackupFromCache()).toThrow(/завантажуються/i);

    await refreshFinykSqliteState(client, activeUserId);
    expect(readFinykBackupFromCache().monthlyPlan).toBeUndefined();
  });

  it("keeps the new account's export available when a previous restore finishes after switching", async () => {
    const secondUserId = "finyk-backup-second-user";
    const secondBudget = { id: "budget-second-user", limit: 750 };
    await client.run(
      `INSERT INTO finyk_budgets (id, user_id, data_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      [
        secondBudget.id,
        secondUserId,
        JSON.stringify(secondBudget),
        seededAt,
        seededAt,
      ],
    );
    await refreshFinykSqliteState(client, userId);

    let activeUserId = userId;
    let signalAcquisition!: () => void;
    const acquiring = new Promise<void>((resolve) => {
      signalAcquisition = resolve;
    });
    let releaseClient!: () => void;
    const ready = new Promise<void>((resolve) => {
      releaseClient = resolve;
    });
    registerFinykDualWriteContext({
      getUserId: () => activeUserId,
      async getMigrationClient() {
        signalAcquisition();
        await ready;
        return client;
      },
      getNow: () => importedAt,
      logger: () => {},
    });

    const restore = persistFinykNormalizedToStorage(
      normalizeFinykBackup({
        version: 2,
        budgets: [{ id: "budget-first-user-import", limit: 1000 }],
      }),
    );
    try {
      await acquiring;
      activeUserId = secondUserId;
      const secondCache = await refreshFinykSqliteState(client, secondUserId);
      expect(readFinykBackupFromCache().budgets).toEqual([secondBudget]);

      releaseClient();
      await expect(restore).rejects.toThrow(/не вдалося оновити/i);
      expect(getCachedFinykSqliteState()).toBe(secondCache);
      expect(
        db
          .prepare(
            "SELECT id, data_json FROM finyk_budgets WHERE user_id = ? AND deleted_at IS NULL",
          )
          .all(secondUserId),
      ).toEqual([
        {
          id: "budget-second-user",
          data_json: '{"id":"budget-second-user","limit":750}',
        },
      ]);
      const exported = readFinykBackupFromCache();
      expect(exported.budgets).toEqual([secondBudget]);
      expect(exported.monthlyPlan).toBeUndefined();
      expect(exported.excludedStatTxIds).toEqual([]);
    } finally {
      releaseClient();
      await restore.catch(() => {});
    }
  });

  it("keeps existing rows when a legacy backup explicitly carries an empty row slice", async () => {
    register();
    await persistFinykNormalizedToStorage(
      normalizeFinykBackup({ version: 1, budgets: [{ id: "b-existing" }] }),
    );

    register(async () => client, "2026-12-28T08:01:00.000Z");
    await persistFinykNormalizedToStorage(
      normalizeFinykBackup({ version: 1, budgets: [] }),
    );
    expect(
      db.prepare("SELECT id FROM finyk_budgets WHERE deleted_at IS NULL").all(),
    ).toEqual([{ id: "b-existing" }]);
  });

  it("rejects a missing writer and a partial SQLite write failure", async () => {
    await expect(persistFinykNormalizedToStorage(legacyPlan)).rejects.toThrow(
      /сховище/i,
    );

    db.exec(`CREATE TRIGGER reject_finyk_prefs BEFORE UPDATE ON finyk_prefs
      BEGIN SELECT RAISE(FAIL, 'prefs restore failed'); END;`);
    register();
    const backup = normalizeFinykBackup({
      version: 1,
      budgets: [{ id: "b-restored" }],
      monthlyPlan: { income: 1000 },
    });
    await expect(persistFinykNormalizedToStorage(backup)).rejects.toThrow(
      /не вдалося відновити/i,
    );
    expect(
      db.prepare("SELECT id FROM finyk_budgets WHERE deleted_at IS NULL").all(),
    ).toEqual([{ id: "b-restored" }]);
    expect(readFinykBackupFromCache()).toMatchObject({
      monthlyPlan: { income: 2000 },
      budgets: [{ id: "b-restored" }],
    });
  });
});
