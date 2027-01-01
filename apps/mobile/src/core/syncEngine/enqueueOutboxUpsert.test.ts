/**
 * Tests for the mobile sync v2 outbox enqueue helper and its integration
 * with the dual-write adapters (routine + finyk).
 *
 * Two levels:
 *  1. Unit — enqueueOutboxUpsert helper: inserts, idempotency, userId guard.
 *  2. Integration — adapter-level: calling applyRoutineDualWriteOps /
 *     applyFinykDualWriteOps writes both to the module table and appends
 *     a row to sync_op_outbox (fire-and-forget enqueue is checked after
 *     the in-memory SQLite promises have settled).
 *
 * Uses better-sqlite3 for an in-memory DB so tests are fast and hermetic.
 */
import Database from "better-sqlite3";
import type { Database as BetterSqliteDatabase } from "better-sqlite3";

import {
  createSqliteAdapter,
  type SqliteMigrationClient,
} from "@sergeant/db-schema/migrate/sqlite";
import {
  ROUTINE_CLIENT_MIGRATIONS,
  ROUTINE_MIGRATIONS_TABLE,
  FINYK_CLIENT_MIGRATIONS,
  FINYK_MIGRATIONS_TABLE,
} from "@sergeant/db-schema/sqlite";
import { runMigrations } from "@sergeant/db-schema/migrate/runner";

import {
  enqueueOutboxUpsert,
  type OutboxUpsertInput,
} from "./enqueueOutboxUpsert";

// Routine adapter
import { applyRoutineDualWriteOps } from "../../modules/routine/lib/sqliteWriter/adapter";
import { migrateRoutine } from "../../modules/routine/lib/clientMigrate";
// Finyk adapter
import { applyFinykDualWriteOps } from "../../modules/finyk/lib/sqliteWriter/adapter";

// ---------------------------------------------------------------------------
// Shared fixture helpers
// ---------------------------------------------------------------------------

function makeSqliteClient(db: BetterSqliteDatabase): SqliteMigrationClient {
  return {
    exec(sql) {
      db.exec(sql);
    },
    run(sql, params) {
      db.prepare(sql).run(...((params ?? []) as unknown[]));
    },
    all<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): R[] {
      const stmt = db.prepare(sql);
      return (params
        ? stmt.all(...(params as unknown[]))
        : stmt.all()) as unknown as R[];
    },
  };
}

interface OutboxRow extends Record<string, unknown> {
  id: number;
  user_id: string;
  table_name: string;
  op: string;
  row: string;
  idempotency_key: string;
}

function listOutboxRows(client: SqliteMigrationClient): OutboxRow[] {
  return client.all<OutboxRow>(
    `SELECT id, user_id, table_name, op, row, idempotency_key
       FROM sync_op_outbox
      ORDER BY id ASC`,
    [],
  ) as unknown as OutboxRow[];
}

function settleOutboxWrites(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

// ---------------------------------------------------------------------------
// 1. Unit: enqueueOutboxUpsert helper
// ---------------------------------------------------------------------------

describe("enqueueOutboxUpsert helper (mobile)", () => {
  let db: BetterSqliteDatabase;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = makeSqliteClient(db);
    await runMigrations({
      adapter: createSqliteAdapter(client),
      files: ROUTINE_CLIENT_MIGRATIONS,
      tableName: ROUTINE_MIGRATIONS_TABLE,
    });
  });

  afterEach(() => {
    db.close();
  });

  const baseInput: OutboxUpsertInput = {
    userId: "user-1",
    table: "routine_entries",
    op: "insert",
    row: { id: "h1:2026-07-10", user_id: "user-1" },
    clientTs: "2026-07-10T08:00:00.000Z",
    idempotencyKey: "test-key-001",
  };

  it("inserts a row and returns { inserted: true }", async () => {
    const result = await enqueueOutboxUpsert(client, baseInput);
    expect(result.inserted).toBe(true);
    expect(typeof result.id).toBe("number");

    const rows = listOutboxRows(client);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.user_id).toBe("user-1");
    expect(rows[0]?.table_name).toBe("routine_entries");
    expect(rows[0]?.op).toBe("insert");
  });

  it("is idempotent — calling with the same idempotency key returns { inserted: false }", async () => {
    const first = await enqueueOutboxUpsert(client, baseInput);
    const second = await enqueueOutboxUpsert(client, baseInput);

    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(false);
    expect(second.id).toBe(first.id);
    expect(listOutboxRows(client)).toHaveLength(1);
  });

  it("підтверджує вставку лише одному з конкурентних викликів", async () => {
    const results = await Promise.all([
      enqueueOutboxUpsert(client, baseInput),
      enqueueOutboxUpsert(makeSqliteClient(db), {
        ...baseInput,
        row: { ...baseInput.row, name: "Duplicate" },
      }),
    ]);

    expect(results[0]?.id).toBe(results[1]?.id);
    expect(results.filter((result) => result.inserted)).toHaveLength(1);
    expect(listOutboxRows(client)).toEqual([
      expect.objectContaining({
        id: results[0]?.id,
        row: JSON.stringify(baseInput.row),
      }),
    ]);
  });

  it("повертає помилку SQLite і дозволяє повторити запис із тим самим ключем", async () => {
    db.exec(`
      CREATE TRIGGER block_enqueue BEFORE INSERT ON sync_op_outbox
      BEGIN SELECT RAISE(ABORT, 'outbox write failed'); END;
    `);
    await expect(enqueueOutboxUpsert(client, baseInput)).rejects.toThrow(
      "outbox write failed",
    );
    expect(listOutboxRows(client)).toEqual([]);

    db.exec("DROP TRIGGER block_enqueue");
    await expect(enqueueOutboxUpsert(client, baseInput)).resolves.toEqual({
      id: expect.any(Number),
      inserted: true,
    });
    expect(listOutboxRows(client)).toHaveLength(1);
  });

  it("повідомляє про пропущений запис, коли в черзі немає його ключа", async () => {
    db.exec(`
      CREATE TRIGGER ignore_enqueue BEFORE INSERT ON sync_op_outbox
      BEGIN SELECT RAISE(IGNORE); END;
    `);
    await expect(enqueueOutboxUpsert(client, baseInput)).rejects.toThrow(
      'idempotency_key="test-key-001", got 0',
    );
    expect(listOutboxRows(client)).toEqual([]);
  });

  it.each(["", null])("відхиляє некоректний userId %p", async (userId) => {
    await expect(
      enqueueOutboxUpsert(client, { ...baseInput, userId: userId as string }),
    ).rejects.toThrow("userId is required");
    expect(listOutboxRows(client)).toEqual([]);
  });

  it("serialises row as JSON string", async () => {
    await enqueueOutboxUpsert(client, {
      ...baseInput,
      idempotencyKey: "key-json",
      row: { id: "x", nested: { a: 1 } },
    });
    const rows = listOutboxRows(client);
    const parsed: unknown = JSON.parse(rows[0]?.row as string);
    expect(parsed).toEqual({ id: "x", nested: { a: 1 } });
  });

  it.each([
    { version: "порожня база", migrations: [] },
    {
      version: "стара черга без user_id",
      migrations: ROUTINE_CLIENT_MIGRATIONS.filter(
        ({ name }) => name < "006_sync_op_outbox_user_id.sql",
      ),
    },
  ])(
    "записує першу операцію без відкриття Рутини ($version)",
    async ({ migrations }) => {
      const coldDb = new Database(":memory:");
      const coldClient = makeSqliteClient(coldDb);
      try {
        if (migrations.length > 0) {
          await runMigrations({
            adapter: createSqliteAdapter(coldClient),
            files: migrations,
            tableName: ROUTINE_MIGRATIONS_TABLE,
          });
        }
        await expect(
          enqueueOutboxUpsert(coldClient, baseInput),
        ).resolves.toEqual({
          id: expect.any(Number),
          inserted: true,
        });
        expect(listOutboxRows(coldClient)).toEqual([
          expect.objectContaining({
            user_id: "user-1",
            idempotency_key: "test-key-001",
          }),
        ]);
      } finally {
        coldDb.close();
      }
    },
  );

  it("розблоковує запис після одноразового збою спільної міграції", async () => {
    const coldDb = new Database(":memory:");
    const coldClient = makeSqliteClient(coldDb);
    const error = new Error("SQLite temporarily unavailable");
    const exec = jest.spyOn(coldClient, "exec").mockImplementationOnce(() => {
      throw error;
    });
    try {
      const results = await Promise.allSettled([
        enqueueOutboxUpsert(coldClient, baseInput),
        migrateRoutine(coldClient),
      ]);
      expect(results).toEqual([
        { status: "rejected", reason: error },
        { status: "rejected", reason: error },
      ]);
      expect(exec).toHaveBeenCalledTimes(1);

      const [first] = await Promise.all([
        enqueueOutboxUpsert(coldClient, baseInput),
        migrateRoutine(coldClient),
      ]);
      expect(first.inserted).toBe(true);
      expect(listOutboxRows(coldClient)).toHaveLength(1);
    } finally {
      coldDb.close();
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Integration: routine adapter completion-add enqueues into outbox
// ---------------------------------------------------------------------------

describe("routine adapter enqueue integration (mobile)", () => {
  let db: BetterSqliteDatabase;
  let client: SqliteMigrationClient;

  const USER_ID = "user-1";
  const CLIENT_TS = "2026-07-10T09:00:00.000Z";

  beforeEach(async () => {
    db = new Database(":memory:");
    client = makeSqliteClient(db);
    await migrateRoutine(client);
  });

  afterEach(() => {
    db.close();
  });

  it("completion-add writes routine_entries row AND enqueues to outbox", async () => {
    await applyRoutineDualWriteOps(
      client,
      [
        {
          kind: "completion-add",
          habitId: "habit-1",
          dateKey: "2026-07-10",
          habitName: "Run",
        },
      ],
      { userId: USER_ID, clientTs: CLIENT_TS },
    );

    // Module table
    const entries = await client.all<{ id: string; name: string }>(
      `SELECT id, name FROM routine_entries WHERE user_id = ?`,
      [USER_ID],
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.id).toBe("habit-1:2026-07-10");

    await settleOutboxWrites();
    const outbox = listOutboxRows(client);
    const entriesOutbox = outbox.filter(
      (r) => r.table_name === "routine_entries",
    );
    expect(entriesOutbox.length).toBeGreaterThanOrEqual(1);
    expect(entriesOutbox[0]?.op).toBe("insert");
    expect(entriesOutbox[0]?.user_id).toBe(USER_ID);
  });

  it("completion-remove writes a delete outbox entry", async () => {
    // Add first
    await applyRoutineDualWriteOps(
      client,
      [
        {
          kind: "completion-add",
          habitId: "habit-1",
          dateKey: "2026-07-10",
          habitName: "Run",
        },
      ],
      { userId: USER_ID, clientTs: CLIENT_TS },
    );

    const tsLater = "2026-07-10T10:00:00.000Z";

    // Now remove
    await applyRoutineDualWriteOps(
      client,
      [
        {
          kind: "completion-remove",
          habitId: "habit-1",
          dateKey: "2026-07-10",
        },
      ],
      { userId: USER_ID, clientTs: tsLater },
    );

    await settleOutboxWrites();
    const outbox = listOutboxRows(client);
    const deleteOps = outbox.filter(
      (r) => r.table_name === "routine_entries" && r.op === "delete",
    );
    expect(deleteOps.length).toBeGreaterThanOrEqual(1);
    expect(deleteOps[0]?.user_id).toBe(USER_ID);
  });
});

// ---------------------------------------------------------------------------
// 3. Integration: finyk adapter id-upsert enqueues into outbox
// ---------------------------------------------------------------------------

describe("finyk adapter enqueue integration (mobile)", () => {
  let db: BetterSqliteDatabase;
  let client: SqliteMigrationClient;

  const USER_ID = "user-1";
  const CLIENT_TS = "2026-07-10T09:00:00.000Z";

  beforeEach(async () => {
    db = new Database(":memory:");
    client = makeSqliteClient(db);
    // Фінік може відкритися першим, коли спільна черга ще не створена.
    await runMigrations({
      adapter: createSqliteAdapter(client),
      files: FINYK_CLIENT_MIGRATIONS,
      tableName: FINYK_MIGRATIONS_TABLE,
    });
  });

  afterEach(() => {
    db.close();
  });

  it("id-upsert for finyk_hidden_accounts writes to the table AND enqueues outbox", async () => {
    await applyFinykDualWriteOps(
      client,
      [
        {
          kind: "id-upsert",
          table: "finyk_hidden_accounts" as const,
          entry: { id: "acc-001" },
        },
      ],
      { userId: USER_ID, clientTs: CLIENT_TS },
    );

    // Module table
    const rows = await client.all<{ user_id: string }>(
      `SELECT user_id FROM finyk_hidden_accounts WHERE account_id = ?`,
      ["acc-001"],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.user_id).toBe(USER_ID);

    await settleOutboxWrites();
    const outbox = listOutboxRows(client);
    const idOutbox = outbox.filter(
      (r) => r.table_name === "finyk_hidden_accounts",
    );
    expect(idOutbox.length).toBeGreaterThanOrEqual(1);
    expect(idOutbox[0]?.op).toBe("insert");
  });

  it("networth-upsert enqueues into finyk_networth_history outbox", async () => {
    await applyFinykDualWriteOps(
      client,
      [
        {
          kind: "networth-upsert",
          entry: { month: "2026-07", networth: 500_000 },
        },
      ],
      { userId: USER_ID, clientTs: CLIENT_TS },
    );

    await settleOutboxWrites();
    const outbox = listOutboxRows(client);
    const nwOutbox = outbox.filter(
      (r) => r.table_name === "finyk_networth_history",
    );
    expect(nwOutbox.length).toBeGreaterThanOrEqual(1);
    expect(nwOutbox[0]?.op).toBe("insert");
    const parsed = JSON.parse(nwOutbox[0]?.row as string) as {
      month: string;
      networth: number;
    };
    expect(parsed.month).toBe("2026-07");
    expect(parsed.networth).toBe(500_000);
  });

  it("mono-debt-link ops do NOT enqueue (local-only table)", async () => {
    await applyFinykDualWriteOps(
      client,
      [
        {
          kind: "mono-debt-link-upsert",
          entry: { transactionId: "tx-1", debtIdsJson: '["d1"]' },
        },
      ],
      { userId: USER_ID, clientTs: CLIENT_TS },
    );

    await settleOutboxWrites();
    const outboxTable = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sync_op_outbox'",
    );
    expect(outboxTable.get()).toBeUndefined();
  });
});
