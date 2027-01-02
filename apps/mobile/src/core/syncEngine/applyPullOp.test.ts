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
  ROUTINE_CLIENT_MIGRATIONS,
  ROUTINE_MIGRATIONS_TABLE,
} from "@sergeant/db-schema/sqlite";
import { runMigrations } from "@sergeant/db-schema/migrate/runner";
import { habitSkipKey } from "@sergeant/routine-domain";

import { applyPullOp, __resetApplyPullOpCachesForTests } from "./applyPullOp";
import { createSyncEngineReaderRuntime } from "./syncEngineReader";
import { migrateNutrition } from "@/modules/nutrition/lib/clientMigrate";
import {
  clearNutritionSqliteCache,
  getCachedNutritionSqliteState,
  refreshNutritionSqliteState,
} from "@/modules/nutrition/lib/sqliteReader";
import {
  clearSqliteRoutineStateCache,
  getCachedSqliteRoutineState,
  refreshSqliteRoutineState,
} from "@/modules/routine/lib/sqliteReader";
import { readPullSinceCursor, writePullSinceCursor } from "./syncOpCursor";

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

  it("defaults pull_since to 0 and persists updates", async () => {
    expect(await readPullSinceCursor(client)).toBe(0);
    await writePullSinceCursor(client, 42);
    expect(await readPullSinceCursor(client)).toBe(42);
  });

  it("is idempotent — writing the same value twice keeps the latest", async () => {
    await writePullSinceCursor(client, 10);
    await writePullSinceCursor(client, 10);
    expect(await readPullSinceCursor(client)).toBe(10);
  });
});

describe("applyPullOp (mobile)", () => {
  let db: BetterSqliteDatabase;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    __resetApplyPullOpCachesForTests();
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
    clearSqliteRoutineStateCache();
    clearNutritionSqliteCache();
  });

  it("refreshes the warm nutrition goal journal after a pull and preserves append-only history", async () => {
    const userId = "user-1";
    await migrateNutrition(client);
    await refreshNutritionSqliteState(client, userId);
    const createdAt = "2026-07-10T08:00:00.000Z";
    const retraction = "2026-07-12T08:00:00.000Z";
    const row = {
      id: "goal-1",
      user_id: userId,
      effective_from: "2026-07-10",
      kcal: 1800,
      protein_g: 90.5,
    };
    const insert: SyncV2PullOp = {
      id: 1,
      table: "nutrition_goal_periods",
      op: "insert",
      row,
      client_ts: createdAt,
      server_ts: createdAt,
      origin_device_id: "other-device",
    };
    const pull = jest
      .fn()
      .mockResolvedValueOnce({ ops: [insert], next_cursor: null })
      .mockResolvedValueOnce({
        ops: [
          { ...insert, id: 2, row: { ...row, kcal: 2200 } },
          { ...insert, id: 3, op: "update", row: { ...row, kcal: 2300 } },
          {
            ...insert,
            id: 4,
            row: { ...row, id: "bad-date", effective_from: "10/07/2026" },
          },
          {
            ...insert,
            id: 5,
            row: { ...row, id: "wrong-user", user_id: "user-2" },
          },
        ],
        next_cursor: null,
      })
      .mockResolvedValueOnce({
        ops: [
          {
            ...insert,
            id: 6,
            op: "delete",
            row: { id: row.id, user_id: userId },
            client_ts: retraction,
          },
          { ...insert, id: 7 },
        ],
        next_cursor: null,
      });
    const runtime = createSyncEngineReaderRuntime({
      pull,
      resolveClient: async () => client,
      resolveUserId: async () => userId,
      originDeviceId: "local-device",
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
      eventTarget: {
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      },
      intervalMs: 60_000,
      limit: 100,
    });

    expect(getCachedNutritionSqliteState().goalPeriods).toEqual([]);
    await expect(runtime.pullOnce()).resolves.toMatchObject({
      applied: 1,
      rejected: 0,
    });
    expect(getCachedNutritionSqliteState().goalPeriods).toEqual([
      expect.objectContaining({
        id: row.id,
        effectiveFrom: row.effective_from,
        kcal: row.kcal,
        proteinG: row.protein_g,
        waterMl: null,
        createdAt,
      }),
    ]);
    await expect(runtime.pullOnce()).resolves.toMatchObject({
      applied: 0,
      skipped: 1,
      rejected: 3,
    });
    await expect(runtime.pullOnce()).resolves.toMatchObject({
      applied: 1,
      skipped: 1,
    });
    expect(getCachedNutritionSqliteState().goalPeriods).toEqual([
      expect.objectContaining({
        id: row.id,
        kcal: row.kcal,
        deletedAt: retraction,
      }),
    ]);
    expect(await readPullSinceCursor(client)).toBe(7);
  });

  it("preserves goal snapshot metadata and rejects malformed journal rows", async () => {
    await migrateNutrition(client);
    const userId = "user-1";
    const timestamp = "2026-07-12T08:00:00.000Z";
    const row = {
      id: "goal-snapshot",
      user_id: userId,
      effective_from: "2026-07-10",
      origin: "preset",
      created_at: "2026-07-09T08:00:00.000Z",
      deleted_at: "2026-07-11T08:00:00.000Z",
      water_ml: 1500,
    };
    const snapshot: SyncV2PullOp = {
      id: 8,
      table: "nutrition_goal_periods",
      op: "insert",
      row,
      client_ts: timestamp,
      server_ts: timestamp,
      origin_device_id: null,
    };
    for (const invalid of [
      { id: null },
      { id: "" },
      { effective_from: null },
      { origin: "unknown-origin" },
      { origin: 1 },
    ]) {
      await expect(
        applyPullOp(
          client,
          { ...snapshot, row: { ...row, ...invalid } },
          userId,
          "local",
        ),
      ).resolves.toBe("rejected");
    }
    await expect(applyPullOp(client, snapshot, userId, "local")).resolves.toBe(
      "applied",
    );
    const cache = await refreshNutritionSqliteState(client, userId);
    expect(cache.goalPeriods).toEqual([
      expect.objectContaining({
        id: row.id,
        origin: row.origin,
        createdAt: row.created_at,
        deletedAt: row.deleted_at,
        waterMl: row.water_ml,
      }),
    ]);
  });

  it("reads a synced skip from SQLite and drops it after a newer delete", async () => {
    const table = "routine_habit_skips";
    const user = "user-1";
    const timestamp = "2026-07-10T08:00:00.000Z";
    const base = {
      id: 1,
      table,
      origin_device_id: "other-device",
      client_ts: timestamp,
      server_ts: timestamp,
      op: "insert" as const,
      row: {
        user_id: user,
        skip_key: habitSkipKey("habit-1", "2026-07-10"),
        reason: "travel",
        note: "У дорозі",
        at: timestamp,
        deleted_at: null,
      },
    };
    expect(await applyPullOp(client, base, user, "local-device")).toBe(
      "applied",
    );
    await refreshSqliteRoutineState(client, user);
    expect(getCachedSqliteRoutineState().skips).toEqual({
      "habit-1": {
        "2026-07-10": { reason: "travel", note: "У дорозі", at: timestamp },
      },
    });

    const deletedAt = "2026-07-10T09:00:00.000Z";
    expect(
      await applyPullOp(
        client,
        {
          ...base,
          id: 2,
          op: "delete",
          row: { user_id: user, skip_key: base.row.skip_key },
          client_ts: deletedAt,
          server_ts: deletedAt,
        },
        user,
        "local-device",
      ),
    ).toBe("applied");
    expect(await applyPullOp(client, base, user, "local-device")).toBe(
      "skipped",
    );
    await refreshSqliteRoutineState(client, user);
    expect(getCachedSqliteRoutineState().skips).toEqual({});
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

  it("restores a routine skip when a newer insert omits deleted_at", async () => {
    const userId = "user-1";
    const skipKey = habitSkipKey("habit-1", "2026-07-10");
    const insertedAt = "2026-07-10T08:00:00.000Z";
    const removedAt = "2026-07-10T09:00:00.000Z";
    const restoredAt = "2026-07-10T10:00:00.000Z";
    const base = {
      id: 20,
      table: "routine_habit_skips",
      op: "insert" as const,
      client_ts: insertedAt,
      server_ts: insertedAt,
      origin_device_id: "device-b",
      row: {
        user_id: userId,
        skip_key: skipKey,
        reason: "travel",
        note: "У дорозі",
        at: insertedAt,
      },
    };
    const deleted = {
      ...base,
      id: 21,
      op: "delete" as const,
      client_ts: removedAt,
      row: { user_id: userId, skip_key: skipKey },
    };
    const restored = {
      ...base,
      id: 22,
      client_ts: restoredAt,
      row: { ...base.row, note: "У дорозі до вечора", at: restoredAt },
    };

    expect(await applyPullOp(client, base, userId, "device-a")).toBe("applied");
    expect(await applyPullOp(client, deleted, userId, "device-a")).toBe(
      "applied",
    );
    await refreshSqliteRoutineState(client, userId);
    expect(getCachedSqliteRoutineState().skips).toEqual({});

    expect(await applyPullOp(client, restored, userId, "device-a")).toBe(
      "applied",
    );
    expect(await applyPullOp(client, deleted, userId, "device-a")).toBe(
      "skipped",
    );
    expect(await applyPullOp(client, restored, userId, "device-a")).toBe(
      "skipped",
    );
    await refreshSqliteRoutineState(client, userId);
    expect(getCachedSqliteRoutineState().skips).toEqual({
      "habit-1": {
        "2026-07-10": {
          reason: "travel",
          note: "У дорозі до вечора",
          at: restoredAt,
        },
      },
    });
  });

  it("keeps an explicit tombstone on a pulled routine skip snapshot", async () => {
    const userId = "user-1";
    const timestamp = "2026-07-10T08:00:00.000Z";
    const skipKey = habitSkipKey("habit-1", "2026-07-10");
    const op = {
      id: 23,
      table: "routine_habit_skips",
      op: "insert" as const,
      client_ts: timestamp,
      server_ts: timestamp,
      origin_device_id: null,
      row: {
        user_id: userId,
        skip_key: skipKey,
        reason: "travel",
        note: "У дорозі",
        at: timestamp,
        deleted_at: timestamp,
      },
    };

    expect(await applyPullOp(client, op, userId, "device-a")).toBe("applied");
    expect(
      await client.all(
        `SELECT deleted_at FROM routine_habit_skips WHERE user_id = ? AND skip_key = ?`,
        [userId, skipKey],
      ),
    ).toEqual([{ deleted_at: timestamp }]);
    await refreshSqliteRoutineState(client, userId);
    expect(getCachedSqliteRoutineState().skips).toEqual({});
  });

  it("rejects pulls without a composite key and skips deletes of missing entries", async () => {
    const userId = "user-1";
    const timestamp = "2026-07-10T08:00:00.000Z";
    const base = {
      id: 24,
      op: "delete" as const,
      client_ts: timestamp,
      server_ts: timestamp,
      origin_device_id: "device-b",
    };

    expect(
      await applyPullOp(
        client,
        { ...base, table: "routine_habit_skips", row: { user_id: userId } },
        userId,
        "device-a",
      ),
    ).toBe("rejected");
    expect(
      await applyPullOp(
        client,
        {
          ...base,
          id: 25,
          table: "routine_entries",
          row: { user_id: userId, id: "habit-1:2026-07-10" },
        },
        userId,
        "device-a",
      ),
    ).toBe("skipped");
    expect(await client.all(`SELECT id FROM routine_entries`)).toEqual([]);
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

  it("applies routine_streaks increment and clamps negative", async () => {
    const userId = "u1";
    const timestamp = "2026-07-10T08:00:00.000Z";
    const base = {
      id: 30,
      table: "routine_streaks",
      client_ts: timestamp,
      server_ts: timestamp,
      origin_device_id: "device-b",
    };
    const readStreak = async () =>
      (
        await client.all(
          `SELECT current_streak, longest_streak, last_completed_at
           FROM routine_streaks WHERE user_id = ?`,
          [userId],
        )
      )[0];
    const increment = (id: number, delta: number) =>
      applyPullOp(
        client,
        { ...base, id, op: "increment", row: { user_id: userId, delta } },
        userId,
        "device-a",
      );

    expect(await increment(30, -1)).toBe("applied");
    expect(await readStreak()).toEqual({
      current_streak: 0,
      longest_streak: 0,
      last_completed_at: null,
    });

    expect(
      await applyPullOp(
        client,
        {
          ...base,
          id: 31,
          op: "insert",
          row: {
            user_id: userId,
            current_streak: 5,
            longest_streak: 6,
            last_completed_at: timestamp,
          },
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");
    expect(await increment(32, 2)).toBe("applied");
    expect(await readStreak()).toEqual({
      current_streak: 7,
      longest_streak: 7,
      last_completed_at: timestamp,
    });

    expect(await increment(33, -8)).toBe("applied");
    expect(await increment(34, 1.5)).toBe("rejected");
    expect(await readStreak()).toEqual({
      current_streak: 0,
      longest_streak: 7,
      last_completed_at: timestamp,
    });

    expect(
      await applyPullOp(
        client,
        { ...base, id: 35, op: "delete", row: { user_id: userId } },
        userId,
        "device-a",
      ),
    ).toBe("applied");
    expect(await readStreak()).toBeUndefined();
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
