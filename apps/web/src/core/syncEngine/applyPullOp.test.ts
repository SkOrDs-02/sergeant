import { describe, expect, it, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import type { Database as BetterSqliteDatabase } from "better-sqlite3";

import {
  createSqliteAdapter,
  type SqliteMigrationClient,
} from "@sergeant/db-schema/migrate/sqlite";
import {
  NUTRITION_CLIENT_MIGRATIONS,
  ROUTINE_CLIENT_MIGRATIONS,
} from "@sergeant/db-schema/sqlite";
import { runMigrations } from "@sergeant/db-schema/migrate/runner";

import {
  applyPullOp,
  __resetApplyPullOpCachesForTests,
} from "./applyPullOp.js";
import { readPullSinceCursor, writePullSinceCursor } from "./syncOpCursor.js";
import { restoreFromSnapshot } from "./snapshotRestore.js";

function makeSqliteClient(db: BetterSqliteDatabase): SqliteMigrationClient {
  return {
    exec(sql) {
      db.exec(sql);
    },
    run(sql, params) {
      db.prepare(sql).run(...(params as unknown[]));
    },
    all(sql, params) {
      const stmt = db.prepare(sql);
      return (
        params ? stmt.all(...(params as unknown[])) : stmt.all()
      ) as never;
    },
  };
}

describe("syncOpCursor", () => {
  let db: BetterSqliteDatabase;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = makeSqliteClient(db);
    await runMigrations({
      adapter: createSqliteAdapter(client),
      files: ROUTINE_CLIENT_MIGRATIONS,
      tableName: "__migrations",
    });
  });

  afterEach(() => {
    db.close();
  });

  it("defaults pull_since to 0 and persists updates", async () => {
    expect(await readPullSinceCursor(client, "u-cursor")).toBe(0);
    await writePullSinceCursor(client, "u-cursor", 42);
    expect(await readPullSinceCursor(client, "u-cursor")).toBe(42);
  });

  it("keeps the pull cursor per user on a shared store", async () => {
    // Regression: `sync_op_cursor` has no `user_id`, and on the kvvfs
    // fallback every account shares one physical store. `sync_op_log.id`
    // is server-global, so account B's session pushed the single bare
    // cursor past account A's own ops — A then signed back in on a device
    // whose rows logout had wiped and pulled nothing (measured 2026-08-06).
    await writePullSinceCursor(client, "u-b", 900);
    expect(await readPullSinceCursor(client, "u-a")).toBe(0);
    await writePullSinceCursor(client, "u-a", 10);
    expect(await readPullSinceCursor(client, "u-b")).toBe(900);
  });
});

describe("applyPullOp", () => {
  let db: BetterSqliteDatabase;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    __resetApplyPullOpCachesForTests();
    db = new Database(":memory:");
    client = makeSqliteClient(db);
    await runMigrations({
      adapter: createSqliteAdapter(client),
      files: ROUTINE_CLIENT_MIGRATIONS,
      tableName: "__migrations",
    });
  });

  afterEach(() => {
    db.close();
  });

  it("applies a newer routine_entries upsert and skips stale replay", async () => {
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

    const stale = {
      ...baseOp,
      id: 11,
      client_ts: "2026-07-10T07:00:00.000Z",
      row: { ...baseOp.row, name: "Stale" },
    };
    expect(await applyPullOp(client, stale, userId, "device-a")).toBe(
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

  it("skips ops of retired pushups tables instead of rejecting them", async () => {
    for (const table of ["routine_pushups", "fizruk_pushups"]) {
      expect(
        await applyPullOp(
          client,
          {
            id: 1,
            table,
            op: "insert",
            row: { user_id: "u1", date_key: "2026-09-01", reps: 20 },
            client_ts: "2026-09-01T08:00:00.000Z",
            server_ts: "2026-09-01T08:00:00.000Z",
            origin_device_id: null,
          },
          "u1",
          "device-a",
        ),
      ).toBe("skipped");
    }
  });

  it("rejects unsupported tables and applies when origin_device_id is null", async () => {
    expect(
      await applyPullOp(
        client,
        {
          id: 1,
          table: "sync_op_outbox",
          op: "insert",
          row: { user_id: "u1" },
          client_ts: "2026-07-10T08:00:00.000Z",
          server_ts: "2026-07-10T08:00:00.000Z",
          origin_device_id: null,
        },
        "u1",
        "device-a",
      ),
    ).toBe("rejected");

    expect(
      await applyPullOp(
        client,
        {
          id: 2,
          table: "routine_entries",
          op: "insert",
          row: {
            id: "null-origin",
            user_id: "u1",
            name: "From server",
            completed_at: null,
            created_at: "2026-07-10T08:00:00.000Z",
            deleted_at: null,
          },
          client_ts: "2026-07-10T08:00:00.000Z",
          server_ts: "2026-07-10T08:00:00.000Z",
          origin_device_id: null,
        },
        "u1",
        "device-a",
      ),
    ).toBe("applied");
  });

  it("rejects routine_entries when id or user_id is invalid", async () => {
    expect(
      await applyPullOp(
        client,
        {
          id: 3,
          table: "routine_entries",
          op: "insert",
          row: {
            id: 42,
            user_id: "u1",
            name: "Bad id type",
          },
          client_ts: "2026-07-10T08:00:00.000Z",
          server_ts: "2026-07-10T08:00:00.000Z",
          origin_device_id: "device-b",
        },
        "u1",
        "device-a",
      ),
    ).toBe("rejected");

    expect(
      await applyPullOp(
        client,
        {
          id: 4,
          table: "routine_entries",
          op: "insert",
          row: {
            id: "habit1",
            user_id: "other-user",
            name: "Wrong user",
          },
          client_ts: "2026-07-10T08:00:00.000Z",
          server_ts: "2026-07-10T08:00:00.000Z",
          origin_device_id: "device-b",
        },
        "u1",
        "device-a",
      ),
    ).toBe("rejected");
  });

  it("soft-deletes routine_entries and skips delete when row is missing", async () => {
    const userId = "u-del";
    const rowId = "habit-del:2026-07-10";
    const ts = "2026-07-10T10:00:00.000Z";

    await applyPullOp(
      client,
      {
        id: 5,
        table: "routine_entries",
        op: "insert",
        row: {
          id: rowId,
          user_id: userId,
          name: "To delete",
          completed_at: null,
          created_at: ts,
          deleted_at: null,
        },
        client_ts: ts,
        server_ts: ts,
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );

    expect(
      await applyPullOp(
        client,
        {
          id: 6,
          table: "routine_entries",
          op: "delete",
          row: { id: rowId, user_id: userId },
          client_ts: "2026-07-10T11:00:00.000Z",
          server_ts: "2026-07-10T11:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");

    const deleted = await client.all<{ deleted_at: string | null }>(
      `SELECT deleted_at FROM routine_entries WHERE id = ?`,
      [rowId],
    );
    expect(deleted[0]?.deleted_at).toBe("2026-07-10T11:00:00.000Z");

    expect(
      await applyPullOp(
        client,
        {
          id: 7,
          table: "routine_entries",
          op: "delete",
          row: { id: "missing-row", user_id: userId },
          client_ts: "2026-07-10T12:00:00.000Z",
          server_ts: "2026-07-10T12:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("skipped");
  });

  // audit E-1: PK `routine_entries` детермінований (`habitId:dateKey`), тож
  // локальний tombstone НЕ має блокувати повторний чекін того самого дня.
  it("resurrects locally soft-deleted routine_entries on a newer op", async () => {
    const userId = "u-tomb";
    const rowId = "habit-tomb:2026-07-10";
    const deletedTs = "2026-07-10T09:00:00.000Z";

    await client.run(
      `INSERT INTO routine_entries
         (id, user_id, name, completed_at, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?)`,
      [rowId, userId, "Gone", deletedTs, deletedTs, deletedTs],
    );

    expect(
      await applyPullOp(
        client,
        {
          id: 8,
          table: "routine_entries",
          op: "update",
          row: {
            id: rowId,
            user_id: userId,
            name: "Revive attempt",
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
      ),
    ).toBe("applied");

    const revived = await client.all<{
      name: string;
      completed_at: string | null;
      deleted_at: string | null;
    }>(
      `SELECT name, completed_at, deleted_at FROM routine_entries WHERE id = ?`,
      [rowId],
    );
    expect(revived[0]).toMatchObject({
      name: "Revive attempt",
      completed_at: "2026-07-10T10:00:00.000Z",
      deleted_at: null,
    });
  });

  // Контр-кейс: stale pull проти tombstone-у і далі скіпається (isStaleLocal).
  it("skips stale ops against locally soft-deleted routine_entries", async () => {
    const userId = "u-tomb-stale";
    const rowId = "habit-tomb-stale:2026-07-10";
    const deletedTs = "2026-07-10T09:00:00.000Z";

    await client.run(
      `INSERT INTO routine_entries
         (id, user_id, name, completed_at, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?)`,
      [rowId, userId, "Gone", deletedTs, deletedTs, deletedTs],
    );

    expect(
      await applyPullOp(
        client,
        {
          id: 81,
          table: "routine_entries",
          op: "update",
          row: {
            id: rowId,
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
      ),
    ).toBe("skipped");

    const stillDeleted = await client.all<{
      name: string;
      deleted_at: string | null;
    }>(`SELECT name, deleted_at FROM routine_entries WHERE id = ?`, [rowId]);
    expect(stillDeleted[0]).toMatchObject({
      name: "Gone",
      deleted_at: deletedTs,
    });
  });

  it("covers routine_streaks increment, delete, and upsert branches", async () => {
    const userId = "u-streak";

    expect(
      await applyPullOp(
        client,
        {
          id: 9,
          table: "routine_streaks",
          op: "increment",
          row: { user_id: userId, delta: 2.5 },
          client_ts: "2026-07-10T08:00:00.000Z",
          server_ts: "2026-07-10T08:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("rejected");

    expect(
      await applyPullOp(
        client,
        {
          id: 10,
          table: "routine_streaks",
          op: "increment",
          row: { user_id: userId, delta: 3 },
          client_ts: "2026-07-10T08:00:00.000Z",
          server_ts: "2026-07-10T08:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");

    let streak = await client.all<{
      current_streak: number;
      longest_streak: number;
    }>(
      `SELECT current_streak, longest_streak FROM routine_streaks WHERE user_id = ?`,
      [userId],
    );
    expect(streak[0]).toEqual({ current_streak: 3, longest_streak: 3 });

    expect(
      await applyPullOp(
        client,
        {
          id: 11,
          table: "routine_streaks",
          op: "increment",
          row: { user_id: userId, delta: 2 },
          client_ts: "2026-07-10T09:00:00.000Z",
          server_ts: "2026-07-10T09:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");

    streak = await client.all<{
      current_streak: number;
      longest_streak: number;
    }>(
      `SELECT current_streak, longest_streak FROM routine_streaks WHERE user_id = ?`,
      [userId],
    );
    expect(streak[0]).toEqual({ current_streak: 5, longest_streak: 5 });

    expect(
      await applyPullOp(
        client,
        {
          id: 12,
          table: "routine_streaks",
          op: "insert",
          row: {
            user_id: "other",
            current_streak: 1,
            longest_streak: 1,
          },
          client_ts: "2026-07-10T10:00:00.000Z",
          server_ts: "2026-07-10T10:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("rejected");

    expect(
      await applyPullOp(
        client,
        {
          id: 13,
          table: "routine_streaks",
          op: "delete",
          row: { user_id: userId },
          client_ts: "2026-07-10T11:00:00.000Z",
          server_ts: "2026-07-10T11:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");

    streak = await client.all(
      `SELECT user_id FROM routine_streaks WHERE user_id = ?`,
      [userId],
    );
    expect(streak).toHaveLength(0);
  });

  it("applies generic registry rows via routine_habits and routine_tags", async () => {
    const userId = "u-generic";
    const habitId = "habit-generic-1";

    expect(
      await applyPullOp(
        client,
        {
          id: 14,
          table: "routine_habits",
          op: "insert",
          row: {
            id: habitId,
            user_id: userId,
            name: "Meditate",
            archived: true,
            tag_ids_json: ["t1"],
          },
          client_ts: "2026-07-10T08:00:00.000Z",
          server_ts: "2026-07-10T08:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");

    const habit = await client.all<{ name: string; archived: number }>(
      `SELECT name, archived FROM routine_habits WHERE id = ?`,
      [habitId],
    );
    expect(habit[0]?.name).toBe("Meditate");
    expect(habit[0]?.archived).toBe(1);

    expect(
      await applyPullOp(
        client,
        {
          id: 15,
          table: "routine_habits",
          op: "update",
          row: {
            id: habitId,
            user_id: userId,
            name: "Stale habit",
          },
          client_ts: "2026-07-10T07:00:00.000Z",
          server_ts: "2026-07-10T07:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("skipped");

    expect(
      await applyPullOp(
        client,
        {
          id: 16,
          table: "routine_habits",
          op: "delete",
          row: { id: habitId, user_id: userId },
          client_ts: "2026-07-10T09:00:00.000Z",
          server_ts: "2026-07-10T09:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");

    const tagId = "tag-1";
    expect(
      await applyPullOp(
        client,
        {
          id: 17,
          table: "routine_tags",
          op: "insert",
          row: {
            id: tagId,
            user_id: userId,
            name: "Health",
            scope: "habit",
          },
          client_ts: "2026-07-10T08:30:00.000Z",
          server_ts: "2026-07-10T08:30:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");

    expect(
      await applyPullOp(
        client,
        {
          id: 18,
          table: "routine_tags",
          op: "insert",
          row: {
            id: tagId,
            user_id: "wrong-user",
            name: "Rejected",
          },
          client_ts: "2026-07-10T08:40:00.000Z",
          server_ts: "2026-07-10T08:40:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("rejected");

    expect(
      await applyPullOp(
        client,
        {
          id: 19,
          table: "routine_tags",
          op: "insert",
          row: {
            user_id: userId,
            name: "Missing id pk",
          },
          client_ts: "2026-07-10T08:50:00.000Z",
          server_ts: "2026-07-10T08:50:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("rejected");
  });

  it("scopes the LWW lookup by user_id so another partition's row cannot block or be tombstoned", async () => {
    // Regression: `routine_habits` (like most module tables) keys on `id`
    // alone, and on the kvvfs fallback every partition shares one physical
    // store. The unscoped lookup made the anonymous→profile handoff read
    // its OWN source row as the LWW comparand, return "skipped", and then
    // delete that row during cleanup — the data survived only on the
    // server (browser QA 2026-08-06).
    const sharedId = "habit-shared-pk";
    const ts = "2026-07-10T08:00:00.000Z";

    await applyPullOp(
      client,
      {
        id: 30,
        table: "routine_habits",
        op: "insert",
        row: { id: sharedId, user_id: "u-owner", name: "Owner habit" },
        client_ts: ts,
        server_ts: ts,
        origin_device_id: "device-b",
      },
      "u-owner",
      "device-a",
    );

    // Same primary key, same timestamp, different user — must still apply.
    expect(
      await applyPullOp(
        client,
        {
          id: 31,
          table: "routine_habits",
          op: "insert",
          row: { id: sharedId, user_id: "u-other", name: "Other habit" },
          client_ts: ts,
          server_ts: ts,
          origin_device_id: "device-b",
        },
        "u-other",
        "device-a",
      ),
    ).toBe("applied");

    // A delete from one partition must not tombstone the other's row.
    await applyPullOp(
      client,
      {
        id: 32,
        table: "routine_habits",
        op: "delete",
        row: { id: sharedId, user_id: "u-other" },
        client_ts: "2026-07-10T09:00:00.000Z",
        server_ts: "2026-07-10T09:00:00.000Z",
        origin_device_id: "device-b",
      },
      "u-other",
      "device-a",
    );

    const owner = await client.all<{ deleted_at: string | null }>(
      `SELECT deleted_at FROM routine_habits WHERE id = ? AND user_id = ?`,
      [sharedId, "u-owner"],
    );
    expect(owner[0]?.deleted_at ?? null).toBeNull();
  });

  it("воскрешає локальний tombstone новішим op (generic-шлях, чистий LWW)", async () => {
    // Сервер живе за чистим LWW (`guardUuidPkApply`, регресія SERGEANT-WEB-T),
    // а клієнт тримав власний tombstone-guard — і розʼїзд моделей давав тишу:
    // «Скасувати» в тості повертало рядок, сервер його приймав, а другий
    // пристрій скіпав оп і просував курсор. Далі скіпалися й УСІ наступні
    // правки, бо `deleted_at` локально вже не скидався.
    const userId = "u-resurrect";
    const rowId = "habit-resurrect";

    await applyPullOp(
      client,
      {
        id: 40,
        table: "routine_habits",
        op: "insert",
        row: { id: rowId, user_id: userId, name: "Бюджет" },
        client_ts: "2026-07-10T08:00:00.000Z",
        server_ts: "2026-07-10T08:00:00.000Z",
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );

    // T1 — видалення на пристрої A доїхало сюди.
    expect(
      await applyPullOp(
        client,
        {
          id: 41,
          table: "routine_habits",
          op: "delete",
          row: { id: rowId, user_id: userId },
          client_ts: "2026-07-10T09:00:00.000Z",
          server_ts: "2026-07-10T09:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");

    // T2 > T1 — «Скасувати» в тості: той самий id, `deleted_at: null`.
    expect(
      await applyPullOp(
        client,
        {
          id: 42,
          table: "routine_habits",
          op: "insert",
          row: {
            id: rowId,
            user_id: userId,
            name: "Бюджет",
            deleted_at: null,
          },
          client_ts: "2026-07-10T10:00:00.000Z",
          server_ts: "2026-07-10T10:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");

    const revived = await client.all<{
      name: string;
      deleted_at: string | null;
    }>(
      `SELECT name, deleted_at FROM routine_habits WHERE id = ? AND user_id = ?`,
      [rowId, userId],
    );
    expect(revived[0]).toMatchObject({ name: "Бюджет", deleted_at: null });

    // І наступна правка того ж рядка теж доїжджає — саме це ламалось
    // найдовше, бо локальний `deleted_at` не скидався ніколи.
    expect(
      await applyPullOp(
        client,
        {
          id: 43,
          table: "routine_habits",
          op: "update",
          row: {
            id: rowId,
            user_id: userId,
            name: "Бюджет на їжу",
            deleted_at: null,
          },
          client_ts: "2026-07-10T11:00:00.000Z",
          server_ts: "2026-07-10T11:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");
    const renamed = await client.all<{ name: string }>(
      `SELECT name FROM routine_habits WHERE id = ? AND user_id = ?`,
      [rowId, userId],
    );
    expect(renamed[0]?.name).toBe("Бюджет на їжу");
  });

  it("воскрешає tombstone insert-ом БЕЗ ключа deleted_at (data-02, реальна форма writer-ів)", async () => {
    // Writer-и кладуть в outbox insert-рядок без `deleted_at`
    // (`{id, user_id, data_json}` тощо), сервер віддає `op.row` як є. Раніше
    // upsert будувався лише з колонок, присутніх у рядку, тож локальний
    // tombstone не скидався: запис «Повернути» лишався видаленим на інших і
    // нових пристроях. Тест з явним `deleted_at: null` цього не ловив.
    const userId = "u-resurrect-nokey";
    const rowId = "habit-resurrect-nokey";
    const base = { id: rowId, user_id: userId, name: "Бюджет" };

    await applyPullOp(
      client,
      {
        id: 60,
        table: "routine_habits",
        op: "insert",
        row: base,
        client_ts: "2026-07-10T08:00:00.000Z",
        server_ts: "2026-07-10T08:00:00.000Z",
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );
    await applyPullOp(
      client,
      {
        id: 61,
        table: "routine_habits",
        op: "delete",
        row: { id: rowId, user_id: userId },
        client_ts: "2026-07-10T09:00:00.000Z",
        server_ts: "2026-07-10T09:00:00.000Z",
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );

    // Insert-оп БЕЗ ключа `deleted_at` (undo після видалення).
    expect(
      await applyPullOp(
        client,
        {
          id: 62,
          table: "routine_habits",
          op: "insert",
          row: base,
          client_ts: "2026-07-10T10:00:00.000Z",
          server_ts: "2026-07-10T10:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");

    const revived = await client.all<{ deleted_at: string | null }>(
      `SELECT deleted_at FROM routine_habits WHERE id = ? AND user_id = ?`,
      [rowId, userId],
    );
    expect(revived[0]?.deleted_at ?? null).toBeNull();
  });

  it("контр-кейс: правка СТАРІША за локальний tombstone і далі скіпається", async () => {
    // Захист від stale-правки лишається на `isStaleLocal` — той самий
    // аргумент, що й у серверному `guardUuidPkApply`.
    const userId = "u-resurrect-stale";
    const rowId = "habit-resurrect-stale";

    await applyPullOp(
      client,
      {
        id: 50,
        table: "routine_habits",
        op: "insert",
        row: { id: rowId, user_id: userId, name: "Бюджет" },
        client_ts: "2026-07-10T08:00:00.000Z",
        server_ts: "2026-07-10T08:00:00.000Z",
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );
    await applyPullOp(
      client,
      {
        id: 51,
        table: "routine_habits",
        op: "delete",
        row: { id: rowId, user_id: userId },
        client_ts: "2026-07-10T09:00:00.000Z",
        server_ts: "2026-07-10T09:00:00.000Z",
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );

    expect(
      await applyPullOp(
        client,
        {
          id: 52,
          table: "routine_habits",
          op: "update",
          row: {
            id: rowId,
            user_id: userId,
            name: "Stale revive",
            deleted_at: null,
          },
          client_ts: "2026-07-10T08:30:00.000Z",
          server_ts: "2026-07-10T08:30:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("skipped");

    const stillDeleted = await client.all<{
      name: string;
      deleted_at: string | null;
    }>(
      `SELECT name, deleted_at FROM routine_habits WHERE id = ? AND user_id = ?`,
      [rowId, userId],
    );
    expect(stillDeleted[0]?.name).toBe("Бюджет");
    expect(stillDeleted[0]?.deleted_at).not.toBeNull();
  });

  it("generic delete on tables without deleted_at is a hard DELETE (skipped when row absent) and reuses pragma caches", async () => {
    const userId = "u-prefs";

    expect(
      await applyPullOp(
        client,
        {
          id: 20,
          table: "routine_prefs",
          op: "delete",
          row: { user_id: userId },
          client_ts: "2026-07-10T08:00:00.000Z",
          server_ts: "2026-07-10T08:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("skipped");

    await applyPullOp(
      client,
      {
        id: 21,
        table: "routine_prefs",
        op: "insert",
        row: { user_id: userId, data_json: '{"theme":"dark"}' },
        client_ts: "2026-07-10T08:00:00.000Z",
        server_ts: "2026-07-10T08:00:00.000Z",
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );

    expect(
      await applyPullOp(
        client,
        {
          id: 22,
          table: "routine_prefs",
          op: "update",
          row: { user_id: userId, data_json: '{"theme":"light"}' },
          client_ts: "2026-07-10T09:00:00.000Z",
          server_ts: "2026-07-10T09:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");
  });

  it("treats non-finite local updated_at as not stale", async () => {
    const userId = "u-bad-ts";
    const rowId = "habit-bad-ts";

    await client.run(
      `INSERT INTO routine_entries
         (id, user_id, name, completed_at, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, NULL, ?, ?, NULL)`,
      [rowId, userId, "Old", "2026-07-10T08:00:00.000Z", "not-a-date"],
    );

    expect(
      await applyPullOp(
        client,
        {
          id: 23,
          table: "routine_entries",
          op: "update",
          row: {
            id: rowId,
            user_id: userId,
            name: "Fresh name",
            completed_at: null,
            created_at: "2026-07-10T08:00:00.000Z",
            deleted_at: null,
          },
          client_ts: "2026-07-10T09:00:00.000Z",
          server_ts: "2026-07-10T09:00:00.000Z",
          origin_device_id: "device-b",
        },
        userId,
        "device-a",
      ),
    ).toBe("applied");
  });
});

/**
 * Append-only pull-шлях журналу цілей КБЖВ (W1-KBJU-APPEND, стадія 1).
 *
 * Головне, що доводить цей блок: генеричний шлях (`ON CONFLICT DO UPDATE`)
 * НЕ застосовується до журналу. Для LWW-таблиці перезапис — норма; для
 * журналу намірів це стирання історії: сходинка, яка вже описала минулий
 * тиждень, заднім числом стала б іншою.
 */
describe("applyPullOp — nutrition_goal_periods (W1-KBJU-APPEND стадія 1)", () => {
  let db: BetterSqliteDatabase;
  let client: SqliteMigrationClient;

  const userId = "user-1";
  const PERIOD_ID = "gp::2026-07-25::1800:140:55:180:2500::device-b";

  function pullOp(over: Record<string, unknown> = {}) {
    return {
      id: 200,
      table: "nutrition_goal_periods",
      op: "insert" as const,
      row: {
        id: PERIOD_ID,
        user_id: userId,
        effective_from: "2026-07-25",
        kcal: 1800,
        protein_g: 140,
        fat_g: 55,
        carbs_g: 180,
        water_ml: 2500,
        origin: "manual",
        created_at: "2026-07-25T07:00:00.000Z",
        deleted_at: null,
      },
      client_ts: "2026-07-25T08:00:00.000Z",
      server_ts: "2026-07-25T08:00:01.000Z",
      origin_device_id: "device-b",
      ...over,
    };
  }

  beforeEach(async () => {
    __resetApplyPullOpCachesForTests();
    db = new Database(":memory:");
    client = makeSqliteClient(db);
    await runMigrations({
      adapter: createSqliteAdapter(client),
      files: NUTRITION_CLIENT_MIGRATIONS,
      tableName: "__nutrition_migrations",
    });
  });

  afterEach(() => {
    db.close();
  });

  it("вставляє сходинку з чужого пристрою", async () => {
    expect(await applyPullOp(client, pullOp(), userId, "device-a")).toBe(
      "applied",
    );
    const rows = await client.all<{ effective_from: string; kcal: number }>(
      `SELECT effective_from, kcal FROM nutrition_goal_periods WHERE id = ?`,
      [PERIOD_ID],
    );
    expect(rows[0]).toMatchObject({ effective_from: "2026-07-25", kcal: 1800 });
  });

  it("повторна доставка — skipped, тіло НЕ переписується", async () => {
    // Ось де генеричний шлях зробив би `DO UPDATE` і поміняв би 1800 на
    // 240 у вже записаній сходинці.
    await applyPullOp(client, pullOp(), userId, "device-a");
    expect(
      await applyPullOp(
        client,
        pullOp({ id: 201, row: { ...pullOp().row, kcal: 240 } }),
        userId,
        "device-a",
      ),
    ).toBe("skipped");
    const rows = await client.all<{ kcal: number }>(
      `SELECT kcal FROM nutrition_goal_periods WHERE id = ?`,
      [PERIOD_ID],
    );
    expect(rows[0]!.kcal).toBe(1800);
  });

  it("op='update' відхиляється — історія не редагується", async () => {
    expect(
      await applyPullOp(client, pullOp({ op: "update" }), userId, "device-a"),
    ).toBe("rejected");
  });

  it("op='delete' ставить лише tombstone", async () => {
    await applyPullOp(client, pullOp(), userId, "device-a");
    expect(
      await applyPullOp(
        client,
        pullOp({ id: 202, op: "delete" }),
        userId,
        "device-a",
      ),
    ).toBe("applied");
    const rows = await client.all<{ kcal: number; deleted_at: string | null }>(
      `SELECT kcal, deleted_at FROM nutrition_goal_periods WHERE id = ?`,
      [PERIOD_ID],
    );
    // Рядок на місці, тіло ціле — прибрано лише з поля зору резолвера.
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kcal).toBe(1800);
    expect(rows[0]!.deleted_at).not.toBeNull();
  });

  it("відновлює ретракцію зі знімка без переписування історичної цілі", async () => {
    await runMigrations({
      adapter: createSqliteAdapter(client),
      files: ROUTINE_CLIENT_MIGRATIONS,
      tableName: "__routine_migrations",
    });
    const retractedAt = "2026-07-27T08:00:00.000Z";
    await applyPullOp(client, pullOp(), userId, "device-a");

    const fetchSnapshot = async () => ({
      ops: [
        {
          ...pullOp(),
          id: 210,
          client_ts: retractedAt,
          server_ts: retractedAt,
          origin_device_id: null,
          row: { ...pullOp().row, kcal: 999, deleted_at: retractedAt },
        },
      ],
      as_of_op_id: 210,
      next_cursor: null,
    });
    const changedTables: string[] = [];
    const deps = {
      client,
      userId,
      fetchSnapshot,
      isConstraintFailure: () => false,
      onTableChanged: (table: string) => changedTables.push(table),
    };
    await restoreFromSnapshot(deps);
    await restoreFromSnapshot(deps);
    expect(
      await applyPullOp(client, pullOp({ id: 211 }), userId, "device-a"),
    ).toBe("skipped");
    expect(
      await client.all(
        "SELECT kcal, deleted_at, updated_at FROM nutrition_goal_periods",
      ),
    ).toEqual([
      { kcal: 1800, deleted_at: retractedAt, updated_at: retractedAt },
    ]);
    expect(changedTables).toEqual(["nutrition_goal_periods"]);
    expect(await readPullSinceCursor(client, userId)).toBe(210);
  });

  it("не зараховує ретракцію відсутньої або вже ретрактованої цілі як запис", async () => {
    const retractedAt = "2026-07-27T08:00:00.000Z";
    const retract = {
      ...pullOp(),
      id: 211,
      op: "delete" as const,
      client_ts: retractedAt,
    };
    expect(await applyPullOp(client, retract, userId, "device-a")).toBe(
      "skipped",
    );
    await applyPullOp(client, pullOp(), userId, "device-a");
    expect(await applyPullOp(client, retract, userId, "device-a")).toBe(
      "applied",
    );
    expect(
      await applyPullOp(
        client,
        { ...retract, id: 212, client_ts: "2026-07-28T08:00:00.000Z" },
        userId,
        "device-a",
      ),
    ).toBe("skipped");
    expect(
      await client.all("SELECT deleted_at FROM nutrition_goal_periods"),
    ).toEqual([{ deleted_at: retractedAt }]);
  });

  it("дві одночасні доставки тієї самої цілі дають один запис", async () => {
    const outcomes = await Promise.all([
      applyPullOp(client, pullOp(), userId, "device-a"),
      applyPullOp(client, { ...pullOp(), id: 213 }, userId, "device-a"),
    ]);
    expect(outcomes.sort()).toEqual(["applied", "skipped"]);
    expect(await client.all("SELECT kcal FROM nutrition_goal_periods")).toEqual(
      [{ kcal: 1800 }],
    );
  });

  it("відхиляє чужий user_id і ISO-instant замість day key", async () => {
    expect(await applyPullOp(client, pullOp(), "other-user", "device-a")).toBe(
      "rejected",
    );
    expect(
      await applyPullOp(
        client,
        pullOp({
          id: 203,
          row: { ...pullOp().row, effective_from: "2026-07-25T08:00:00.000Z" },
        }),
        userId,
        "device-a",
      ),
    ).toBe("rejected");
  });

  it("null-цілі приїжджають як null, а не як 0", async () => {
    await applyPullOp(
      client,
      pullOp({ row: { ...pullOp().row, kcal: null, protein_g: null } }),
      userId,
      "device-a",
    );
    const rows = await client.all<{ kcal: number | null }>(
      `SELECT kcal, protein_g FROM nutrition_goal_periods WHERE id = ?`,
      [PERIOD_ID],
    );
    expect(rows[0]!.kcal).toBeNull();
  });

  it("відхиляє ціль без ключа або дня початку", async () => {
    for (const missing of [{ id: null }, { effective_from: null }]) {
      const op = pullOp({ row: { ...pullOp().row, ...missing } });
      expect(await applyPullOp(client, op, userId, "device-a")).toBe(
        "rejected",
      );
    }
    expect(await client.all("SELECT id FROM nutrition_goal_periods")).toEqual(
      [],
    );
  });

  it("підставляє походження й час створення для старої цілі без цих полів", async () => {
    const op = pullOp({
      row: {
        id: PERIOD_ID,
        user_id: userId,
        effective_from: "2026-07-25",
        kcal: 0,
      },
    });
    expect(await applyPullOp(client, op, userId, "device-a")).toBe("applied");
    expect(
      await client.all(
        "SELECT origin, created_at, kcal, water_ml, deleted_at FROM nutrition_goal_periods",
      ),
    ).toEqual([
      {
        origin: "manual",
        created_at: op.client_ts,
        kcal: 0,
        water_ml: null,
        deleted_at: null,
      },
    ]);
  });
});
