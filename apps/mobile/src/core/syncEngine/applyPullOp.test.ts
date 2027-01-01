/**
 * Mobile tests for applyPullOp + syncOpCursor.
 *
 * Mirrors `apps/web/src/core/syncEngine/applyPullOp.test.ts` adapted for
 * the Jest runtime (no vitest imports, no `.js` import extensions, same
 * `better-sqlite3` fixture pattern used across all mobile unit tests).
 */
import Database from "better-sqlite3";
import type { Database as BetterSqliteDatabase } from "better-sqlite3";
import type { SyncV2PullOp } from "@sergeant/api-client";

import {
  createSqliteAdapter,
  type SqliteMigrationClient,
} from "@sergeant/db-schema/migrate/sqlite";
import {
  FINYK_CLIENT_MIGRATIONS,
  FINYK_MIGRATIONS_TABLE,
  ROUTINE_CLIENT_MIGRATIONS,
  ROUTINE_MIGRATIONS_TABLE,
} from "@sergeant/db-schema/sqlite";
import { runMigrations } from "@sergeant/db-schema/migrate/runner";

import { applyPullOp, CLIENT_PULL_SUPPORTED_TABLES } from "./applyPullOp";
import { ensurePullSchemas } from "./ensurePullSchemas";
import { refreshCachesAfterPull } from "./refreshCachesAfterPull";
import {
  createSyncEngineReaderRuntime,
  type SyncEngineReaderDeps,
} from "./syncEngineReader";
import { readPullSinceCursor, writePullSinceCursor } from "./syncOpCursor";

jest.mock("./refreshCachesAfterPull", () => ({
  refreshCachesAfterPull: jest.fn().mockResolvedValue(undefined),
}));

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

describe("ensurePullSchemas (mobile)", () => {
  it("після часткової відмови готує всі таблиці pull однією спільною спробою", async () => {
    const db = new Database(":memory:");
    const client = makeSqliteClient(db);
    const exec = client.exec;
    jest.spyOn(client, "exec").mockImplementation((sql) => {
      if (sql.includes(`"${FINYK_MIGRATIONS_TABLE}"`)) {
        throw new Error("SQLite unavailable");
      }
      return exec(sql);
    });

    try {
      await expect(ensurePullSchemas(client)).rejects.toThrow(
        "SQLite unavailable",
      );
      expect(await readPullSinceCursor(client, "u1")).toBe(0);
      jest.mocked(client.exec).mockRestore();

      const ready = ensurePullSchemas(client);
      expect(ensurePullSchemas(client)).toBe(ready);
      await ready;
      expect(ensurePullSchemas(client)).toBe(ready);

      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .pluck()
        .all();
      expect(tables).toEqual(
        expect.arrayContaining([...CLIENT_PULL_SUPPORTED_TABLES]),
      );
    } finally {
      db.close();
    }
  });
});

describe("syncOpCursor (mobile)", () => {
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

  function habitOp(userId: string, id: number): SyncV2PullOp {
    return {
      id,
      table: "routine_habits",
      op: "insert",
      row: { id: `habit-${id}`, user_id: userId, name: "Morning run" },
      client_ts: "2026-07-10T08:00:00.000Z",
      server_ts: "2026-07-10T08:00:01.000Z",
      origin_device_id: "device-b",
    };
  }

  function makeReader(
    pull: SyncEngineReaderDeps["pull"],
    resolveUserId: SyncEngineReaderDeps["resolveUserId"],
    readSessionKey?: () => Promise<string | null>,
  ) {
    return createSyncEngineReaderRuntime({
      pull,
      resolveClient: async () => client,
      withPullTransaction: async (apply) => {
        db.exec("BEGIN");
        try {
          await apply(client);
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      resolveUserId,
      ...(readSessionKey ? { readSessionKey } : {}),
      originDeviceId: "device-a",
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
      eventTarget: {
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      },
      intervalMs: 60_000,
      limit: 100,
    });
  }

  it("defaults pull_since to 0 and persists updates", async () => {
    expect(await readPullSinceCursor(client, "u1")).toBe(0);
    await writePullSinceCursor(client, "u1", 42);
    expect(await readPullSinceCursor(client, "u1")).toBe(42);
  });

  it("is idempotent — writing the same value twice keeps the latest", async () => {
    await writePullSinceCursor(client, "u1", 10);
    await writePullSinceCursor(client, "u1", 10);
    expect(await readPullSinceCursor(client, "u1")).toBe(10);
  });

  it("відновлює старіші операції другого акаунта у спільній SQLite", async () => {
    db.prepare("INSERT INTO sync_op_cursor (key, value_int) VALUES (?, ?)").run(
      "pull_since",
      900,
    );
    let userId = "u1";
    const log = [habitOp("u1", 100), habitOp("u2", 7)];
    const requestedSince: number[] = [];
    const reader = makeReader(
      async (since) => {
        requestedSince.push(since);
        return {
          ops: log.filter((op) => op.id > since && op.row.user_id === userId),
          next_cursor: null,
        };
      },
      async () => userId,
    );

    expect(await reader.pullOnce()).toMatchObject({
      applied: 1,
      lastOpId: 100,
    });
    userId = "u2";
    expect(await reader.pullOnce()).toMatchObject({ applied: 1, lastOpId: 7 });
    userId = "u1";
    expect(await reader.pullOnce()).toMatchObject({
      applied: 0,
      lastOpId: 100,
    });
    expect(requestedSince).toEqual([0, 0, 100]);
    expect(
      db
        .prepare("SELECT id, user_id FROM routine_habits ORDER BY user_id")
        .all(),
    ).toEqual([
      { id: "habit-100", user_id: "u1" },
      { id: "habit-7", user_id: "u2" },
    ]);
  });

  it("не просуває курсор, якщо сторінка повернулася для іншої сесії", async () => {
    const pull = jest
      .fn()
      .mockResolvedValueOnce({ ops: [habitOp("u2", 900)], next_cursor: null })
      .mockImplementationOnce(async (since: number) => ({
        ops: since < 7 ? [habitOp("u1", 7)] : [],
        next_cursor: null,
      }));
    const reader = makeReader(pull, async () => "u1");

    expect(await reader.pullOnce()).toMatchObject({ applied: 0, lastOpId: 0 });
    expect(await reader.pullOnce()).toMatchObject({ applied: 1, lastOpId: 7 });
    expect(db.prepare("SELECT id, user_id FROM routine_habits").all()).toEqual([
      { id: "habit-7", user_id: "u1" },
    ]);
  });

  it.each([null, "new-session"])(
    "відкидає відповідь попередньої сесії (%p)",
    async (nextKey) => {
      let sessionKey: string | null = "old-session";
      const pull = jest
        .fn()
        .mockImplementationOnce(async () => {
          sessionKey = nextKey;
          return { ops: [habitOp("u1", 5)], next_cursor: null };
        })
        .mockResolvedValueOnce({ ops: [habitOp("u2", 7)], next_cursor: null });
      const reader = makeReader(
        pull,
        async () => (sessionKey === "old-session" ? "u1" : "u2"),
        async () => sessionKey,
      );
      await writePullSinceCursor(client, "u1", 4);

      await expect(reader.pullOnce()).resolves.toMatchObject({
        applied: 0,
        lastOpId: 4,
      });
      expect(await readPullSinceCursor(client, "u1")).toBe(4);
      expect(db.prepare("SELECT id FROM routine_habits").all()).toEqual([]);

      sessionKey = "new-session";
      await expect(reader.pullOnce()).resolves.toMatchObject({
        applied: 1,
        lastOpId: 7,
      });
      expect(
        db.prepare("SELECT id, user_id FROM routine_habits").all(),
      ).toEqual([{ id: "habit-7", user_id: "u2" }]);
    },
  );

  it("пропускає мережевий запит, коли локальна сесія вже закрита", async () => {
    const pull = jest.fn();
    const resolveUserId = jest.fn().mockResolvedValue("u1");
    const reader = makeReader(pull, resolveUserId, async () => null);

    await expect(reader.pullOnce()).resolves.toMatchObject({
      pulled: 0,
      lastOpId: 0,
    });
    expect(pull).not.toHaveBeenCalled();
    expect(resolveUserId).not.toHaveBeenCalled();
  });

  it("не починає pull, якщо сесія змінилася під час читання власника", async () => {
    let sessionKey = "initial";
    const pull = jest.fn();
    const reader = makeReader(
      pull,
      async () => {
        sessionKey = "changed";
        return "u1";
      },
      async () => sessionKey,
    );

    await expect(reader.pullOnce()).resolves.toMatchObject({ pulled: 0 });
    expect(pull).not.toHaveBeenCalled();
    expect(await readPullSinceCursor(client, "u1")).toBe(0);
  });

  it("відкладає оновлення кешу записаної сторінки до повернення її акаунта", async () => {
    const refresh = jest.mocked(refreshCachesAfterPull);
    refresh.mockClear();
    let sessionKey = "first";
    const pull = jest
      .fn()
      .mockResolvedValueOnce({ ops: [habitOp("u1", 5)], next_cursor: 5 })
      .mockImplementationOnce(async () => {
        sessionKey = "second";
        return { ops: [], next_cursor: null };
      })
      .mockResolvedValueOnce({ ops: [], next_cursor: null });
    const reader = makeReader(
      pull,
      async () => "u1",
      async () => sessionKey,
    );

    await expect(reader.pullOnce()).resolves.toMatchObject({
      applied: 1,
      lastOpId: 5,
    });
    expect(await readPullSinceCursor(client, "u1")).toBe(5);
    expect(refresh).not.toHaveBeenCalled();

    await expect(reader.pullOnce()).resolves.toMatchObject({
      applied: 0,
      lastOpId: 5,
    });
    expect(refresh.mock.calls).toEqual([
      [client, "u1", new Set(["routine_habits"])],
    ]);
  });

  it.each([
    ["routine_habits", "пізніша операція"],
    ["sync_op_cursor", "запис курсора"],
  ])("після збою %s (%s) повторює приріст рівно один раз", async (table) => {
    const habit = habitOp("u1", 2);
    const increment: SyncV2PullOp = {
      ...habit,
      id: 1,
      table: "routine_streaks",
      op: "increment",
      row: { user_id: "u1", delta: 3 },
    };
    db.exec(`
      CREATE TRIGGER fail_pull_write BEFORE INSERT ON ${table}
      BEGIN SELECT RAISE(ABORT, 'pull write failed'); END;
    `);
    const reader = makeReader(
      async (since) => ({
        ops: [increment, habit].filter((op) => op.id > since),
        next_cursor: null,
      }),
      async () => "u1",
    );
    const readStreak = db.prepare(
      "SELECT current_streak FROM routine_streaks WHERE user_id = 'u1'",
    );

    await expect(reader.pullOnce()).rejects.toThrow("pull write failed");
    expect(await readPullSinceCursor(client, "u1")).toBe(0);
    expect(readStreak.get()).toBeUndefined();
    db.exec("DROP TRIGGER fail_pull_write");

    await expect(reader.pullOnce()).resolves.toMatchObject({
      applied: 2,
      lastOpId: 2,
    });
    expect(readStreak.get()).toEqual({ current_streak: 3 });
  });

  it("повторює операцію після створення відсутньої локальної таблиці", async () => {
    const op: SyncV2PullOp = {
      ...habitOp("u1", 5),
      table: "finyk_manual_expenses",
      row: { id: "expense-5", user_id: "u1", data_json: { amount: 1500 } },
    };
    const pull = jest.fn(async (since: number) => ({
      ops: since < op.id ? [op] : [],
      next_cursor: null,
    }));
    const reader = makeReader(pull, async () => "u1");
    await writePullSinceCursor(client, "u1", 4);

    await expect(reader.pullOnce()).rejects.toThrow("finyk_manual_expenses");
    expect(await readPullSinceCursor(client, "u1")).toBe(4);

    await runMigrations({
      adapter: createSqliteAdapter(client),
      files: FINYK_CLIENT_MIGRATIONS,
      tableName: FINYK_MIGRATIONS_TABLE,
    });

    await expect(reader.pullOnce()).resolves.toMatchObject({
      applied: 1,
      lastOpId: 5,
      rejected: 0,
    });
    expect(await readPullSinceCursor(client, "u1")).toBe(5);
    expect(pull.mock.calls).toEqual([
      [4, expect.anything()],
      [4, expect.anything()],
    ]);
    expect(
      db.prepare("SELECT id, data_json FROM finyk_manual_expenses").all(),
    ).toEqual([{ id: "expense-5", data_json: '{"amount":1500}' }]);
  });
});

describe("applyPullOp (mobile)", () => {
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

  it("бере метадані таблиці з поточної бази SQLite", async () => {
    const otherDb = new Database(":memory:");
    const otherClient = makeSqliteClient(otherDb);
    const initialOp: SyncV2PullOp = {
      id: 1,
      table: "finyk_tx_categories",
      op: "insert",
      row: { user_id: "u1", transaction_id: "tx-1", category_id: "cat-1" },
      client_ts: "2026-07-10T08:00:00.000Z",
      server_ts: "2026-07-10T08:00:00.000Z",
      origin_device_id: "device-b",
    };

    try {
      await runMigrations({
        adapter: createSqliteAdapter(client),
        files: FINYK_CLIENT_MIGRATIONS.slice(0, 4),
        tableName: FINYK_MIGRATIONS_TABLE,
      });
      await runMigrations({
        adapter: createSqliteAdapter(otherClient),
        files: FINYK_CLIENT_MIGRATIONS,
        tableName: FINYK_MIGRATIONS_TABLE,
      });
      await expect(
        applyPullOp(client, initialOp, "u1", "device-a"),
      ).resolves.toBe("applied");
      await expect(
        applyPullOp(otherClient, initialOp, "u1", "device-a"),
      ).resolves.toBe("applied");

      const deletedAt = "2026-07-10T09:00:00.000Z";
      await expect(
        applyPullOp(
          otherClient,
          { ...initialOp, id: 2, op: "delete", client_ts: deletedAt },
          "u1",
          "device-a",
        ),
      ).resolves.toBe("applied");
      expect(
        otherDb.prepare("SELECT deleted_at FROM finyk_tx_categories").all(),
      ).toEqual([{ deleted_at: deletedAt }]);
    } finally {
      otherDb.close();
    }
  });

  it("applies a newer routine_entries upsert and skips a stale replay", async () => {
    const userId = "user-1";
    const deviceB = "device-b";

    const baseOp = {
      id: 10,
      table: "routine_entries",
      op: "insert" as const,
      row: {
        id: "habit1:2026-07-10",
        user_id: userId,
        name: "Run",
        completed_at: "2026-07-10T08:00:00.000Z",
        created_at: "2026-07-10T08:00:00.000Z",
        deleted_at: null,
      },
      client_ts: "2026-07-10T08:00:00.000Z",
      server_ts: "2026-07-10T08:00:01.000Z",
      origin_device_id: deviceB,
    };

    expect(await applyPullOp(client, baseOp, userId, "device-a")).toBe(
      "applied",
    );

    const staleOp = {
      ...baseOp,
      id: 11,
      client_ts: "2026-07-10T07:00:00.000Z",
      row: { ...baseOp.row, name: "Stale" },
    };
    expect(await applyPullOp(client, staleOp, userId, "device-a")).toBe(
      "skipped",
    );

    const rows = await client.all<{ name: string }>(
      `SELECT name FROM routine_entries WHERE id = ?`,
      ["habit1:2026-07-10"],
    );
    expect(rows[0]?.name).toBe("Run");
  });

  it("routine_completion_events — insert-only append-шлях (W1-ROUTINE-APPEND)", async () => {
    const userId = "user-1";
    const base = {
      id: 90,
      table: "routine_completion_events",
      op: "insert" as const,
      row: {
        id: "habit1|2026-07-10|2026-07-10T08:00:00.000Z|done|device-b",
        user_id: userId,
        habit_id: "habit1",
        date_key: "2026-07-10",
        state: "done",
        occurred_at: "2026-07-10T08:00:00.000Z",
        tz_offset_min: 180,
        day_anchor: "device-local",
        source: "ui",
        device_id: "device-b",
        created_at: "2026-07-10T08:00:00.000Z",
      },
      client_ts: "2026-07-10T08:00:00.000Z",
      server_ts: "2026-07-10T08:00:01.000Z",
      origin_device_id: "device-b",
    };

    expect(await applyPullOp(client, base, userId, "device-a")).toBe("applied");

    // Повторна доставка тієї самої події — `skipped`, не помилка:
    // `id` детермінований, тож дублікати нормальні.
    expect(
      await applyPullOp(client, { ...base, id: 91 }, userId, "device-a"),
    ).toBe("skipped");

    // update / delete не існують для журналу — сервер такі ops відхиляє
    // (`append_only_violation`), клієнт теж не застосовує.
    for (const op of ["update", "delete"] as const) {
      expect(
        await applyPullOp(client, { ...base, id: 92, op }, userId, "device-a"),
      ).toBe("rejected");
    }

    // Чужий user_id / бита форма — rejected.
    expect(
      await applyPullOp(client, { ...base, id: 93 }, "other-user", "device-a"),
    ).toBe("rejected");
    expect(
      await applyPullOp(
        client,
        { ...base, id: 94, row: { ...base.row, habit_id: 42 } },
        userId,
        "device-a",
      ),
    ).toBe("rejected");

    const rows = await client.all<{
      habit_id: string;
      date_key: string;
      state: string;
      day_anchor: string;
      device_id: string;
    }>(`SELECT * FROM routine_completion_events`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      habit_id: "habit1",
      date_key: "2026-07-10",
      state: "done",
      day_anchor: "device-local",
      device_id: "device-b",
    });
  });

  it("skips echo ops from the same origin device", async () => {
    const deviceA = "device-a";
    const outcome = await applyPullOp(
      client,
      {
        id: 1,
        table: "routine_entries",
        op: "insert",
        row: {
          id: "x",
          user_id: "u1",
          name: "Echo",
          completed_at: null,
          created_at: "2026-07-10T08:00:00.000Z",
          deleted_at: null,
        },
        client_ts: "2026-07-10T08:00:00.000Z",
        server_ts: "2026-07-10T08:00:00.000Z",
        origin_device_id: deviceA,
      },
      "u1",
      deviceA,
    );
    expect(outcome).toBe("skipped");
  });

  it("застосовує подію скасування відмітки без необов'язкових полів", async () => {
    const timestamp = "2026-07-10T08:00:00.000Z";
    const undo: SyncV2PullOp = {
      id: 1,
      table: "routine_completion_events",
      op: "insert",
      row: {
        id: "undo-event-1",
        user_id: "u1",
        habit_id: "habit-1",
        date_key: "2026-07-10",
        state: "undone",
        tz_offset_min: 2.5,
      },
      client_ts: timestamp,
      server_ts: timestamp,
      origin_device_id: null,
    };
    expect(
      await applyPullOp(
        client,
        { ...undo, row: { ...undo.row, date_key: null } },
        "u1",
        "device-a",
      ),
    ).toBe("rejected");
    expect(await applyPullOp(client, undo, "u1", "device-a")).toBe("applied");
    expect(
      db
        .prepare(
          "SELECT state, occurred_at, tz_offset_min, day_anchor, source, device_id, created_at FROM routine_completion_events",
        )
        .all(),
    ).toEqual([
      {
        state: "undone",
        occurred_at: timestamp,
        tz_offset_min: null,
        day_anchor: "unknown",
        source: "ui",
        device_id: null,
        created_at: timestamp,
      },
    ]);
  });

  it("rejects ops for unsupported tables", async () => {
    const outcome = await applyPullOp(
      client,
      {
        id: 1,
        table: "unknown_table",
        op: "insert",
        row: { user_id: "u1", id: "x" },
        client_ts: "2026-07-10T08:00:00.000Z",
        server_ts: "2026-07-10T08:00:00.000Z",
        origin_device_id: "device-b",
      },
      "u1",
      "device-a",
    );
    expect(outcome).toBe("rejected");
  });

  it("rejects ops for wrong user_id", async () => {
    const outcome = await applyPullOp(
      client,
      {
        id: 1,
        table: "routine_entries",
        op: "insert",
        row: {
          id: "x",
          user_id: "other-user",
          name: "Sneaky",
          completed_at: null,
          created_at: "2026-07-10T08:00:00.000Z",
          deleted_at: null,
        },
        client_ts: "2026-07-10T08:00:00.000Z",
        server_ts: "2026-07-10T08:00:00.000Z",
        origin_device_id: "device-b",
      },
      "u1",
      "device-a",
    );
    expect(outcome).toBe("rejected");
  });

  describe("лічильник серії Routine", () => {
    const userId = "u1";
    const timestamp = "2026-07-10T08:00:00.000Z";
    const snapshot: SyncV2PullOp = {
      id: 2,
      table: "routine_streaks",
      op: "insert",
      row: {
        user_id: userId,
        current_streak: 5,
        longest_streak: 10,
        last_completed_at: timestamp,
      },
      client_ts: timestamp,
      server_ts: timestamp,
      origin_device_id: "device-b",
    };

    function readStreaks() {
      return db
        .prepare(
          "SELECT user_id, current_streak, longest_streak, last_completed_at FROM routine_streaks ORDER BY user_id",
        )
        .all();
    }

    function increment(id: number, delta: unknown) {
      return applyPullOp(
        client,
        { ...snapshot, id, op: "increment", row: { user_id: userId, delta } },
        userId,
        "device-a",
      );
    }

    it("піднімає рекорд і зберігає його, коли серія падає до нуля", async () => {
      expect(await applyPullOp(client, snapshot, userId, "device-a")).toBe(
        "applied",
      );
      expect(await increment(3, 7)).toBe("applied");
      expect(readStreaks()).toEqual([
        {
          user_id: userId,
          current_streak: 12,
          longest_streak: 12,
          last_completed_at: timestamp,
        },
      ]);

      expect(await increment(4, -20)).toBe("applied");
      expect(readStreaks()).toEqual([
        {
          user_id: userId,
          current_streak: 0,
          longest_streak: 12,
          last_completed_at: timestamp,
        },
      ]);
    });

    it.each([
      { delta: 3, expected: 3 },
      { delta: -3, expected: 0 },
    ])(
      "створює нову серію для зміни $delta зі значенням $expected",
      async ({ delta, expected }) => {
        expect(await increment(1, delta)).toBe("applied");
        expect(readStreaks()).toEqual([
          {
            user_id: userId,
            current_streak: expected,
            longest_streak: expected,
            last_completed_at: null,
          },
        ]);
      },
    );

    it.each(["2", 1.5, null, undefined])(
      "відхиляє нецілочисельну зміну %s без запису в SQLite",
      async (delta) => {
        expect(await increment(1, delta)).toBe("rejected");
        expect(readStreaks()).toEqual([]);
      },
    );

    it("видаляє серію лише для акаунта з операції", async () => {
      await applyPullOp(client, snapshot, userId, "device-a");
      const other = { ...snapshot, row: { user_id: "u2" } };
      await applyPullOp(client, other, "u2", "device-a");
      const deletion: SyncV2PullOp = {
        ...snapshot,
        id: 3,
        op: "delete",
        row: { user_id: userId },
      };
      expect(await applyPullOp(client, deletion, "u2", "device-a")).toBe(
        "rejected",
      );
      expect(readStreaks()).toHaveLength(2);

      expect(await applyPullOp(client, deletion, userId, "device-a")).toBe(
        "applied",
      );
      expect(readStreaks()).toEqual([
        {
          user_id: "u2",
          current_streak: 0,
          longest_streak: 0,
          last_completed_at: null,
        },
      ]);
    });
  });

  it("пропускає видалення відсутньої відмітки та відхиляє операцію без ключа", async () => {
    const timestamp = "2026-07-10T08:00:00.000Z";
    const deletion: SyncV2PullOp = {
      id: 1,
      table: "routine_entries",
      op: "delete",
      row: { id: "missing:2026-07-10", user_id: "u1" },
      client_ts: timestamp,
      server_ts: timestamp,
      origin_device_id: null,
    };
    expect(await applyPullOp(client, deletion, "u1", "device-a")).toBe(
      "skipped",
    );
    expect(
      await applyPullOp(
        client,
        { ...deletion, row: { user_id: "u1" } },
        "u1",
        "device-a",
      ),
    ).toBe("rejected");
    expect(db.prepare("SELECT id FROM routine_entries").all()).toEqual([]);
  });

  it("зберігає порядок звичок і відхиляє видалення в таблиці без позначки видалення", async () => {
    const timestamp = "2026-07-10T08:00:00.000Z";
    const order: SyncV2PullOp = {
      id: 1,
      table: "routine_habit_order",
      op: "update",
      row: { user_id: "u1", order_json: ["habit-2", "habit-1"] },
      client_ts: timestamp,
      server_ts: timestamp,
      origin_device_id: null,
    };
    expect(await applyPullOp(client, order, "u2", "device-a")).toBe("rejected");
    expect(await applyPullOp(client, order, "u1", "device-a")).toBe("applied");
    expect(
      await applyPullOp(
        client,
        {
          ...order,
          id: 2,
          op: "delete",
          row: { user_id: "u1" },
          client_ts: "2026-07-10T09:00:00.000Z",
        },
        "u1",
        "device-a",
      ),
    ).toBe("rejected");
    expect(
      db
        .prepare(
          "SELECT user_id, order_json, updated_at FROM routine_habit_order",
        )
        .all(),
    ).toEqual([
      {
        user_id: "u1",
        order_json: '["habit-2","habit-1"]',
        updated_at: timestamp,
      },
    ]);
  });

  it("оновлює нотатку з повним складеним ключем і зберігає рядок іншого акаунта", async () => {
    const timestamp = "2026-07-10T08:00:00.000Z";
    const note: SyncV2PullOp = {
      id: 1,
      table: "routine_completion_notes",
      op: "insert",
      row: { user_id: "u1", note_key: "habit-1:2026-07-10", note: "mine" },
      client_ts: timestamp,
      server_ts: timestamp,
      origin_device_id: null,
    };
    const neighbor = {
      ...note,
      row: { ...note.row, user_id: "u2", note: "other" },
    };
    await applyPullOp(client, note, "u1", "device-a");
    await applyPullOp(client, neighbor, "u2", "device-a");
    const updatedAt = "2026-07-10T09:00:00.000Z";
    const update: SyncV2PullOp = {
      ...note,
      id: 2,
      op: "update",
      row: { ...note.row, note: "updated" },
      client_ts: updatedAt,
    };
    expect(
      await applyPullOp(
        client,
        { ...update, row: { ...update.row, note_key: null } },
        "u1",
        "device-a",
      ),
    ).toBe("rejected");
    expect(await applyPullOp(client, update, "u1", "device-a")).toBe("applied");
    expect(
      db
        .prepare(
          "SELECT user_id, note_key, note, updated_at FROM routine_completion_notes ORDER BY user_id",
        )
        .all(),
    ).toEqual([
      {
        user_id: "u1",
        note_key: note.row.note_key,
        note: "updated",
        updated_at: updatedAt,
      },
      {
        user_id: "u2",
        note_key: note.row.note_key,
        note: "other",
        updated_at: timestamp,
      },
    ]);
  });

  it("applies a routine_entries delete as a soft-delete", async () => {
    const userId = "u1";
    const entryId = "h1:2026-07-10";

    // Insert first
    await applyPullOp(
      client,
      {
        id: 3,
        table: "routine_entries",
        op: "insert",
        row: {
          id: entryId,
          user_id: userId,
          name: "Run",
          completed_at: "2026-07-10T08:00:00.000Z",
          created_at: "2026-07-10T08:00:00.000Z",
          deleted_at: null,
        },
        client_ts: "2026-07-10T08:00:00.000Z",
        server_ts: "2026-07-10T08:00:00.000Z",
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );

    // Now delete it
    const outcome = await applyPullOp(
      client,
      {
        id: 4,
        table: "routine_entries",
        op: "delete",
        row: { id: entryId, user_id: userId },
        client_ts: "2026-07-10T09:00:00.000Z",
        server_ts: "2026-07-10T09:00:00.000Z",
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );
    expect(outcome).toBe("applied");

    const rows = await client.all<{ deleted_at: string | null }>(
      `SELECT deleted_at FROM routine_entries WHERE id = ?`,
      [entryId],
    );
    expect(rows[0]?.deleted_at).toBe("2026-07-10T09:00:00.000Z");
  });

  // audit E-1: PK `routine_entries` детермінований (`habitId:dateKey`), тож
  // локальний tombstone НЕ має блокувати повторний чекін того самого дня.
  it("resurrects locally soft-deleted routine_entries on a newer op", async () => {
    const userId = "u1";
    const entryId = "h-tomb:2026-07-10";
    const deletedTs = "2026-07-10T09:00:00.000Z";

    client.run(
      `INSERT INTO routine_entries
         (id, user_id, name, completed_at, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?)`,
      [entryId, userId, "Gone", deletedTs, deletedTs, deletedTs],
    );

    const outcome = await applyPullOp(
      client,
      {
        id: 5,
        table: "routine_entries",
        op: "update",
        row: {
          id: entryId,
          user_id: userId,
          name: "Revived",
          completed_at: "2026-07-10T10:00:00.000Z",
          created_at: deletedTs,
          deleted_at: null,
        },
        client_ts: "2026-07-10T10:00:00.000Z",
        server_ts: "2026-07-10T10:00:00.000Z",
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );
    expect(outcome).toBe("applied");

    const rows = await client.all<{
      name: string;
      completed_at: string | null;
      deleted_at: string | null;
    }>(
      `SELECT name, completed_at, deleted_at FROM routine_entries WHERE id = ?`,
      [entryId],
    );
    expect(rows[0]).toMatchObject({
      name: "Revived",
      completed_at: "2026-07-10T10:00:00.000Z",
      deleted_at: null,
    });
  });

  // Контр-кейс: stale pull проти tombstone-у і далі скіпається.
  it("skips stale ops against locally soft-deleted routine_entries", async () => {
    const userId = "u1";
    const entryId = "h-tomb-stale:2026-07-10";
    const deletedTs = "2026-07-10T09:00:00.000Z";

    client.run(
      `INSERT INTO routine_entries
         (id, user_id, name, completed_at, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?)`,
      [entryId, userId, "Gone", deletedTs, deletedTs, deletedTs],
    );

    const outcome = await applyPullOp(
      client,
      {
        id: 6,
        table: "routine_entries",
        op: "update",
        row: {
          id: entryId,
          user_id: userId,
          name: "Stale revive",
          completed_at: null,
          created_at: deletedTs,
          deleted_at: null,
        },
        client_ts: "2026-07-10T08:00:00.000Z",
        server_ts: "2026-07-10T08:00:00.000Z",
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );
    expect(outcome).toBe("skipped");

    const rows = await client.all<{ name: string; deleted_at: string | null }>(
      `SELECT name, deleted_at FROM routine_entries WHERE id = ?`,
      [entryId],
    );
    expect(rows[0]).toMatchObject({ name: "Gone", deleted_at: deletedTs });
  });

  // Два тести вище ганяють `routine_entries` — а це СПЕЦХЕНДЛЕР, у якого
  // tombstone-guard-а не було від початку. Дірка ж сиділа в ГЕНЕРИЧНІЙ
  // гілці, і на неї тестів не було взагалі. `routine_habits` іде саме нею,
  // тож таблицю створюємо тут: клієнтські міграції (`ROUTINE_CLIENT_*`)
  // її не везуть.
  describe("генерична гілка: локальний tombstone не блокує новіший оп", () => {
    const userId = "u1";
    const habitId = "hab-tomb";
    const deletedTs = "2026-07-10T09:00:00.000Z";

    beforeEach(() => {
      client.exec(`
        CREATE TABLE IF NOT EXISTS routine_habits (
          id         TEXT PRIMARY KEY,
          user_id    TEXT NOT NULL,
          name       TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        )
      `);
      client.run(
        `INSERT INTO routine_habits
           (id, user_id, name, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [habitId, userId, "Gone", deletedTs, deletedTs, deletedTs],
      );
    });

    async function pull(
      opId: number,
      name: string,
      ts: string,
    ): Promise<string> {
      return applyPullOp(
        client,
        {
          id: opId,
          table: "routine_habits",
          op: "update",
          row: {
            id: habitId,
            user_id: userId,
            name,
            created_at: deletedTs,
            updated_at: ts,
            deleted_at: null,
          },
          client_ts: ts,
          server_ts: ts,
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      );
    }

    it("воскрешає рядок і НЕ блокує наступні правки", async () => {
      // Скасування видалення на іншому пристрої: T2 > T1.
      expect(await pull(10, "Revived", "2026-07-10T10:00:00.000Z")).toBe(
        "applied",
      );
      let rows = await client.all<{ name: string; deleted_at: string | null }>(
        `SELECT name, deleted_at FROM routine_habits WHERE id = ?`,
        [habitId],
      );
      expect(rows[0]).toMatchObject({ name: "Revived", deleted_at: null });

      // Саме це й ламалось найдовше: до фікса `deleted_at` на цьому
      // пристрої не скидався ніколи, тож скіпались і ВСІ наступні правки.
      expect(await pull(11, "Renamed", "2026-07-10T11:00:00.000Z")).toBe(
        "applied",
      );
      rows = await client.all<{ name: string; deleted_at: string | null }>(
        `SELECT name, deleted_at FROM routine_habits WHERE id = ?`,
        [habitId],
      );
      expect(rows[0]).toMatchObject({ name: "Renamed", deleted_at: null });
    });

    it("stale-оп проти tombstone-у і далі скіпається", async () => {
      // Правка, старіша за видалення, — відсіює `isStaleLocal`, не guard.
      expect(await pull(9, "Stale", "2026-07-10T08:00:00.000Z")).toBe(
        "skipped",
      );
      const rows = await client.all<{
        name: string;
        deleted_at: string | null;
      }>(`SELECT name, deleted_at FROM routine_habits WHERE id = ?`, [habitId]);
      expect(rows[0]).toMatchObject({ name: "Gone", deleted_at: deletedTs });
    });
  });
});
