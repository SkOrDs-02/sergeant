import Database from "better-sqlite3";
import type { Database as BetterSqliteDatabase } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createSqliteAdapter,
  type SqliteMigrationClient,
} from "../migrate/adapters/sqlite.js";
import { runMigrations } from "../migrate/runner.js";
import { enqueueOutboxIncrement } from "../sqlite/syncOpOutboxEnqueue.js";
import { drainSyncOpOutbox } from "../sqlite/syncOpOutboxDrain.js";
import {
  ROUTINE_CLIENT_MIGRATIONS,
  ROUTINE_MIGRATIONS_TABLE,
} from "../sqlite/migrations/index.js";
import { SYNC_OP_OUTBOX_OPS } from "../sqlite/routine.js";

/**
 * Integration tests for `drainSyncOpOutbox` (PR #042e-drain of
 * `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`). Runs the full SPIKE +
 * PR #040 + PR #042d-prep migration stack against a fresh
 * `:memory:` engine and exercises every public branch:
 *
 *  1. ordering — pending rows return in `id ASC` (insertion order).
 *  2. status filter — `'rejected'` and `'dead_letter'` rows skipped.
 *  3. retry-due filter — `next_retry_at > now` skipped, `<= now`
 *     and `NULL` returned together.
 *  4. limit — bounded batch; non-positive / non-finite limits short
 *     circuit to `[]` without reading.
 *  5. shape — flat camelCase output with `row` JSON-parsed; round-
 *     trips an `enqueueOutboxIncrement`-written increment envelope.
 *  6. invariant violations — fatal throws on unparseable JSON,
 *     non-object JSON, and an `op` literal outside SYNC_OP_OUTBOX_OPS.
 *  7. cardinality lock on the SYNC_OP_OUTBOX_OPS tuple — drift here
 *     means a CHECK relaxation landed without updating the reader.
 */

function syncClient(db: BetterSqliteDatabase): SqliteMigrationClient {
  return {
    exec(sql) {
      db.exec(sql);
    },
    run(sql, params) {
      db.prepare(sql).run(...(params as unknown[]));
    },
    all<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): R[] {
      const stmt = db.prepare(sql);
      const result = params ? stmt.all(...(params as unknown[])) : stmt.all();
      return result as R[];
    },
  };
}

describe("drainSyncOpOutbox", () => {
  let db: BetterSqliteDatabase;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = syncClient(db);
    await runMigrations({
      adapter: createSqliteAdapter(client),
      files: ROUTINE_CLIENT_MIGRATIONS,
      tableName: ROUTINE_MIGRATIONS_TABLE,
    });
  });

  afterEach(() => {
    db.close();
  });

  describe("ordering and selection", () => {
    it("returns pending rows in insertion order (id ASC)", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      const c = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T11:00:00.000+00:00",
        idempotencyKey: "idem-C",
      });
      const a = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T10:00:00.000+00:00",
        idempotencyKey: "idem-A",
      });
      const b = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T11:30:00.000+00:00",
        idempotencyKey: "idem-B",
      });

      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 100,
        now,
      });
      expect(drained.map((r) => r.id)).toEqual([c.id, a.id, b.id]);
      expect(drained.map((r) => r.idempotencyKey)).toEqual([
        "idem-C",
        "idem-A",
        "idem-B",
      ]);
    });

    it("skips rows with status='rejected' or status='dead_letter'", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      const ok = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T11:00:00.000+00:00",
        idempotencyKey: "idem-ok",
      });
      const rej = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T11:00:00.000+00:00",
        idempotencyKey: "idem-rej",
      });
      const dead = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T11:00:00.000+00:00",
        idempotencyKey: "idem-dead",
      });
      db.prepare(
        `UPDATE sync_op_outbox SET status = ?, reject_reason = ? WHERE id = ?`,
      ).run("rejected", "engine_invalid_delta", rej.id);
      db.prepare(`UPDATE sync_op_outbox SET status = ? WHERE id = ?`).run(
        "dead_letter",
        dead.id,
      );

      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 100,
        now,
      });
      expect(drained.map((r) => r.id)).toEqual([ok.id]);
    });

    it("marks rows behind an older dead_letter row of the same user (sync audit #6)", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      const enqueue = (userId: string, key: string) =>
        enqueueOutboxIncrement(client, {
          userId,
          table: "routine_streaks",
          row: { delta: 1 },
          clientTs: "2026-05-05T11:00:00.000+00:00",
          idempotencyKey: key,
        });
      const before = await enqueue("u-test", "idem-before");
      const dead = await enqueue("u-test", "idem-dead-parent");
      const after = await enqueue("u-test", "idem-after");
      const other = await enqueue("u-other", "idem-other");
      db.prepare(`UPDATE sync_op_outbox SET status = ? WHERE id = ?`).run(
        "dead_letter",
        dead.id,
      );

      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 100,
        now,
      });
      expect(drained.map((r) => [r.id, r.olderDeadLetter])).toEqual([
        [before.id, false],
        [after.id, true],
      ]);
      const otherDrained = await drainSyncOpOutbox(client, {
        userId: "u-other",
        limit: 100,
        now,
      });
      expect(otherDrained.map((r) => [r.id, r.olderDeadLetter])).toEqual([
        [other.id, false],
      ]);
    });

    it("returns next_retry_at IS NULL and next_retry_at <= now together; skips next_retry_at > now", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      const fresh = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T11:00:00.000+00:00",
        idempotencyKey: "idem-fresh",
      });
      const due = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T11:00:00.000+00:00",
        idempotencyKey: "idem-due",
      });
      const future = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T11:00:00.000+00:00",
        idempotencyKey: "idem-future",
      });
      db.prepare(
        `UPDATE sync_op_outbox SET attempts = ?, next_retry_at = ?, last_error = ? WHERE id = ?`,
      ).run(1, "2026-05-05T11:59:59.000Z", "http_503", due.id);
      db.prepare(
        `UPDATE sync_op_outbox SET attempts = ?, next_retry_at = ?, last_error = ? WHERE id = ?`,
      ).run(1, "2026-05-05T12:30:00.000Z", "http_503", future.id);

      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 100,
        now,
      });
      expect(drained.map((r) => r.idempotencyKey)).toEqual([
        "idem-fresh",
        "idem-due",
      ]);
      expect(drained.map((r) => r.id)).toEqual([fresh.id, due.id]);
    });

    it("holds back rows newer than a row still in backoff, except behind unknown_table", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      const enqueue = (key: string, table = "routine_streaks") =>
        enqueueOutboxIncrement(client, {
          userId: "u-test",
          table,
          row: { delta: 1 },
          clientTs: "2026-05-05T11:00:00.000+00:00",
          idempotencyKey: key,
        });
      const before = await enqueue("idem-before");
      const waitingTable = await enqueue(
        "idem-unknown-table",
        "fizruk_exercise_notes",
      );
      const free = await enqueue("idem-free");
      const parent = await enqueue("idem-parent");
      await enqueue("idem-child");
      const backoff = db.prepare(
        `UPDATE sync_op_outbox SET attempts = 1, next_retry_at = ?, last_error = ? WHERE id = ?`,
      );
      backoff.run(
        "2026-05-05T12:05:00.000Z",
        "server_retry:unknown_table",
        waitingTable.id,
      );
      backoff.run("2026-05-05T12:00:30.000Z", "http_503", parent.id);

      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 100,
        now,
      });
      expect(drained.map((r) => r.id)).toEqual([before.id, free.id]);
    });

    it("holds back newer rows of the same table behind unknown_table", async () => {
      // Видалення нотатки не має обігнати її створення: сервер відхилив би
      // його як `not_found`, а створення з ретраю воскресило б рядок.
      const enqueue = (key: string, table: string) =>
        enqueueOutboxIncrement(client, {
          userId: "u-test",
          table,
          row: { delta: 1 },
          clientTs: "2026-05-05T11:00:00.000+00:00",
          idempotencyKey: key,
        });
      const created = await enqueue("idem-create", "fizruk_exercise_notes");
      const deleted = await enqueue("idem-delete", "fizruk_exercise_notes");
      const other = await enqueue("idem-other", "routine_streaks");
      db.prepare(
        `UPDATE sync_op_outbox SET next_retry_at = ?, last_error = ? WHERE id = ?`,
      ).run(
        "2026-05-05T12:05:00.000Z",
        "server_retry:unknown_table",
        created.id,
      );
      const drainAt = async (iso: string) =>
        (
          await drainSyncOpOutbox(client, {
            userId: "u-test",
            limit: 100,
            now: new Date(iso),
          })
        ).map((r) => r.id);

      expect(await drainAt("2026-05-05T12:00:00.000Z")).toEqual([other.id]);
      expect(await drainAt("2026-05-05T12:05:00.000Z")).toEqual([
        created.id,
        deleted.id,
        other.id,
      ]);
    });

    it("returns a row whose next_retry_at equals exactly now (boundary inclusive)", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      const exact = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T11:00:00.000+00:00",
        idempotencyKey: "idem-exact",
      });
      db.prepare(
        `UPDATE sync_op_outbox SET attempts = ?, next_retry_at = ?, last_error = ? WHERE id = ?`,
      ).run(1, "2026-05-05T12:00:00.000Z", "http_503", exact.id);

      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 100,
        now,
      });
      expect(drained.map((r) => r.id)).toEqual([exact.id]);
    });
  });

  describe("userId validation (HIGH-#2 of the T3 audit)", () => {
    it("rejects a missing/empty userId before issuing any query", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      await expect(
        drainSyncOpOutbox(client, { userId: "", limit: 10, now }),
      ).rejects.toThrow(/userId is required/);
    });

    it("rejects a non-string userId", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      await expect(
        drainSyncOpOutbox(client, {
          userId: undefined as unknown as string,
          limit: 10,
          now,
        }),
      ).rejects.toThrow(/userId is required/);
    });
  });

  describe("limit", () => {
    it("caps the batch to `limit`, preserving id ASC order", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      const ids: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        const r = await enqueueOutboxIncrement(client, {
          userId: "u-test",
          table: "routine_streaks",
          row: { delta: 1 },
          clientTs: "2026-05-05T11:00:00.000+00:00",
          idempotencyKey: `idem-${i}`,
        });
        ids.push(r.id);
      }
      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 3,
        now,
      });
      expect(drained.map((r) => r.id)).toEqual(ids.slice(0, 3));
    });

    it("returns [] for non-positive or non-finite limits without touching the table", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: { delta: 1 },
        clientTs: "2026-05-05T11:00:00.000+00:00",
        idempotencyKey: "idem-only",
      });
      // Drop the table after enqueueing — proves the helper short-
      // circuits before issuing a SELECT for non-positive limits.
      db.exec("DROP TABLE sync_op_outbox");
      await expect(
        drainSyncOpOutbox(client, { userId: "u-test", limit: 0, now }),
      ).resolves.toEqual([]);
      await expect(
        drainSyncOpOutbox(client, { userId: "u-test", limit: -1, now }),
      ).resolves.toEqual([]);
      await expect(
        drainSyncOpOutbox(client, { userId: "u-test", limit: Number.NaN, now }),
      ).resolves.toEqual([]);
      await expect(
        drainSyncOpOutbox(client, {
          userId: "u-test",
          limit: Number.POSITIVE_INFINITY,
          now,
        }),
      ).resolves.toEqual([]);
    });

    it("floors a fractional limit to its integer part", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      const ids: number[] = [];
      for (let i = 0; i < 4; i += 1) {
        const r = await enqueueOutboxIncrement(client, {
          userId: "u-test",
          table: "routine_streaks",
          row: { delta: 1 },
          clientTs: "2026-05-05T11:00:00.000+00:00",
          idempotencyKey: `idem-frac-${i}`,
        });
        ids.push(r.id);
      }
      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 2.9,
        now,
      });
      expect(drained.map((r) => r.id)).toEqual(ids.slice(0, 2));
    });
  });

  describe("shape", () => {
    it("returns flat camelCase fields with row JSON-parsed and op narrowed", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      const payload = {
        user_id: "user-7",
        delta: -3,
        meta: { source: "habit-undo", attempts: [1, 2, 3] },
      };
      const enq = await enqueueOutboxIncrement(client, {
        userId: "u-test",
        table: "routine_streaks",
        row: payload,
        clientTs: "2026-05-05T11:30:00.000+00:00",
        idempotencyKey: "idem-shape",
      });

      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 10,
        now,
      });
      expect(drained).toHaveLength(1);
      const only = drained[0]!;
      expect(only.id).toBe(enq.id);
      expect(only.table).toBe("routine_streaks");
      expect(only.op).toBe("increment");
      expect(only.row).toEqual(payload);
      expect(only.clientTs).toBe("2026-05-05T11:30:00.000+00:00");
      expect(only.idempotencyKey).toBe("idem-shape");
      expect(only.attempts).toBe(0);
      expect(only.nextRetryAt).toBeNull();
      expect(only.lastError).toBeNull();
      expect(typeof only.createdAt).toBe("string");
      expect(only.createdAt.length).toBeGreaterThan(0);
    });

    it("returns the legacy LWW ops verbatim (round-trips delete/update/insert payloads)", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      // Insert a legacy LWW row directly — the existing public
      // helpers only cover op='increment'. Keeping this in the test
      // catches drift if a future PR narrows drainSyncOpOutbox.
      db.prepare(
        `INSERT INTO sync_op_outbox
           (user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, 'delete', ?, ?, ?)`,
      ).run(
        "u-test",
        "routine_entries",
        JSON.stringify({ id: "habit-1:2026-05-05" }),
        "2026-05-05T11:00:00.000+00:00",
        "idem-legacy",
      );

      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 10,
        now,
      });
      expect(drained).toHaveLength(1);
      expect(drained[0]).toMatchObject({
        table: "routine_entries",
        op: "delete",
        row: { id: "habit-1:2026-05-05" },
        idempotencyKey: "idem-legacy",
      });
    });
  });

  describe("poison-row quarantine (T3 audit HIGH#3)", () => {
    it("quarantines a row with unparseable JSON and continues draining", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      // Bypass enqueueOutboxIncrement which enforces JSON.stringify;
      // raw INSERT with a malformed payload mimics a corrupted
      // database file rather than a misuse of the public helper.
      db.prepare(
        `INSERT INTO sync_op_outbox
           (id, user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, ?, 'increment', ?, ?, ?)`,
      ).run(
        1,
        "u-test",
        "routine_streaks",
        "{not-json",
        "2026-05-05T11:00:00.000+00:00",
        "idem-broken",
      );
      db.prepare(
        `INSERT INTO sync_op_outbox
           (id, user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, ?, 'increment', ?, ?, ?)`,
      ).run(
        2,
        "u-test",
        "routine_streaks",
        JSON.stringify({ delta: 1 }),
        "2026-05-05T11:00:01.000+00:00",
        "idem-good",
      );

      const events: Array<{ id: number; reason: string }> = [];
      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 10,
        now,
        onQuarantine: (e) => events.push({ id: e.id, reason: e.reason }),
      });

      // Poison row is quarantined; the healthy row still drains.
      expect(drained.map((r) => r.id)).toEqual([2]);
      expect(events).toHaveLength(1);
      expect(events[0]?.id).toBe(1);
      expect(events[0]?.reason).toMatch(/^parse_failed:/);

      const poisonRow = db
        .prepare(
          `SELECT status, reject_reason FROM sync_op_outbox WHERE id = ?`,
        )
        .get(1) as { status: string; reject_reason: string };
      expect(poisonRow.status).toBe("quarantined");
      expect(poisonRow.reject_reason).toMatch(/^parse_failed:/);
    });

    it("quarantines a row whose payload parses to an array", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      db.prepare(
        `INSERT INTO sync_op_outbox
           (user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, 'increment', ?, ?, ?)`,
      ).run(
        "u-test",
        "routine_streaks",
        JSON.stringify([1, 2, 3]),
        "2026-05-05T11:00:00.000+00:00",
        "idem-array",
      );
      const events: Array<{ reason: string }> = [];
      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 10,
        now,
        onQuarantine: (e) => events.push({ reason: e.reason }),
      });
      expect(drained).toHaveLength(0);
      expect(events).toHaveLength(1);
      expect(events[0]?.reason).toBe("non_object_payload:array");
    });

    it("quarantines a row whose payload parses to null", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      db.prepare(
        `INSERT INTO sync_op_outbox
           (user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, 'increment', ?, ?, ?)`,
      ).run(
        "u-test",
        "routine_streaks",
        "null",
        "2026-05-05T11:00:00.000+00:00",
        "idem-null",
      );
      const events: Array<{ reason: string }> = [];
      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 10,
        now,
        onQuarantine: (e) => events.push({ reason: e.reason }),
      });
      expect(drained).toHaveLength(0);
      expect(events).toHaveLength(1);
      expect(events[0]?.reason).toBe("non_object_payload:null");
    });

    it("quarantines a scalar payload without requiring an onQuarantine callback", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      db.prepare(
        `INSERT INTO sync_op_outbox
           (user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, 'increment', ?, ?, ?)`,
      ).run(
        "u-test",
        "routine_streaks",
        "42",
        "2026-05-05T11:00:00.000+00:00",
        "idem-number",
      );

      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 10,
        now,
      });

      expect(drained).toEqual([]);
      const row = db
        .prepare(
          `SELECT status, reject_reason FROM sync_op_outbox WHERE idempotency_key = ?`,
        )
        .get("idem-number") as { status: string; reject_reason: string };
      expect(row).toEqual({
        status: "quarantined",
        reject_reason: "non_object_payload:number",
      });
    });

    it("quarantines a row whose op sits outside SYNC_OP_OUTBOX_OPS", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      // The CHECK constraint blocks an out-of-tuple INSERT, so drop
      // the constraint by recreating the table — this mimics a
      // future migration that relaxes CHECK without updating this
      // reader.
      db.exec("DROP TABLE sync_op_outbox");
      db.exec(`
        CREATE TABLE sync_op_outbox (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id         TEXT NOT NULL,
          table_name      TEXT NOT NULL,
          op              TEXT NOT NULL,
          row             TEXT NOT NULL,
          client_ts       TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          status          TEXT NOT NULL DEFAULT 'pending',
          reject_reason   TEXT,
          attempts        INTEGER NOT NULL DEFAULT 0,
          next_retry_at   TEXT,
          last_error      TEXT,
          created_at      TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      db.prepare(
        `INSERT INTO sync_op_outbox
           (user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, 'merge', ?, ?, ?)`,
      ).run(
        "u-test",
        "routine_streaks",
        JSON.stringify({ delta: 1 }),
        "2026-05-05T11:00:00.000+00:00",
        "idem-bad-op",
      );
      const events: Array<{ reason: string }> = [];
      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 10,
        now,
        onQuarantine: (e) => events.push({ reason: e.reason }),
      });
      expect(drained).toHaveLength(0);
      expect(events).toHaveLength(1);
      expect(events[0]?.reason).toBe("unsupported_op:merge");
    });

    it("does not invoke onQuarantine when no rows are poisoned", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      db.prepare(
        `INSERT INTO sync_op_outbox
           (user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, 'increment', ?, ?, ?)`,
      ).run(
        "u-test",
        "routine_streaks",
        JSON.stringify({ delta: 1 }),
        "2026-05-05T11:00:00.000+00:00",
        "idem-good",
      );
      const events: Array<unknown> = [];
      const drained = await drainSyncOpOutbox(client, {
        userId: "u-test",
        limit: 10,
        now,
        onQuarantine: (e) => events.push(e),
      });
      expect(drained).toHaveLength(1);
      expect(events).toHaveLength(0);
    });

    it("still reports onQuarantine with a quarantine_failed reason when the UPDATE itself throws", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      db.prepare(
        `INSERT INTO sync_op_outbox
           (user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, 'increment', ?, ?, ?)`,
      ).run(
        "u-test",
        "routine_streaks",
        "{not-json",
        "2026-05-05T11:00:00.000+00:00",
        "idem-broken-2",
      );

      // Wrap the real client so the quarantine UPDATE (and only that
      // statement) fails — the SELECT that reads the poison row must
      // still succeed so we reach the best-effort quarantine path.
      const failingUpdateClient: SqliteMigrationClient = {
        exec: client.exec.bind(client),
        all: client.all.bind(client),
        run(sql, params) {
          if (sql.trim().startsWith("UPDATE sync_op_outbox")) {
            throw new Error("disk I/O error");
          }
          return client.run(sql, params);
        },
      };

      const events: Array<{ id: number; reason: string }> = [];
      const drained = await drainSyncOpOutbox(failingUpdateClient, {
        userId: "u-test",
        limit: 10,
        now,
        onQuarantine: (e) => events.push({ id: e.id, reason: e.reason }),
      });

      expect(drained).toEqual([]);
      expect(events).toHaveLength(1);
      expect(events[0]!.reason).toBe("quarantine_failed:disk I/O error");

      // The row's status was NOT actually updated since the UPDATE threw.
      const row = db
        .prepare(`SELECT status FROM sync_op_outbox WHERE idempotency_key = ?`)
        .get("idem-broken-2") as { status: string };
      expect(row.status).toBe("pending");
    });

    it("reports a raw-string quarantine UPDATE failure reason", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      db.prepare(
        `INSERT INTO sync_op_outbox
           (user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, 'increment', ?, ?, ?)`,
      ).run(
        "u-test",
        "routine_streaks",
        "{not-json",
        "2026-05-05T11:00:00.000+00:00",
        "idem-broken-string-throw",
      );

      const failingUpdateClient: SqliteMigrationClient = {
        exec: client.exec.bind(client),
        all: client.all.bind(client),
        run(sql, params) {
          if (sql.trim().startsWith("UPDATE sync_op_outbox")) {
            const rawFailure: unknown = "disk full";
            throw rawFailure;
          }
          return client.run(sql, params);
        },
      };

      const events: Array<{ reason: string }> = [];
      const drained = await drainSyncOpOutbox(failingUpdateClient, {
        userId: "u-test",
        limit: 10,
        now,
        onQuarantine: (e) => events.push({ reason: e.reason }),
      });

      expect(drained).toEqual([]);
      expect(events).toEqual([{ reason: "quarantine_failed:disk full" }]);
    });

    it("reports a raw-string JSON.parse failure reason", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      db.prepare(
        `INSERT INTO sync_op_outbox
           (user_id, table_name, op, row, client_ts, idempotency_key)
         VALUES (?, ?, 'increment', ?, ?, ?)`,
      ).run(
        "u-test",
        "routine_streaks",
        JSON.stringify({ delta: 1 }),
        "2026-05-05T11:00:00.000+00:00",
        "idem-raw-parse",
      );
      const parseSpy = vi.spyOn(JSON, "parse").mockImplementationOnce(() => {
        const rawFailure: unknown = "raw parse failure";
        throw rawFailure;
      });

      try {
        const events: Array<{ reason: string }> = [];
        const drained = await drainSyncOpOutbox(client, {
          userId: "u-test",
          limit: 10,
          now,
          onQuarantine: (e) => events.push({ reason: e.reason }),
        });

        expect(drained).toEqual([]);
        expect(events).toEqual([{ reason: "parse_failed:raw parse failure" }]);
      } finally {
        parseSpy.mockRestore();
      }
    });

    it("propagates SQL errors when the table is missing", async () => {
      const now = new Date("2026-05-05T12:00:00.000Z");
      db.exec("DROP TABLE sync_op_outbox");
      await expect(
        drainSyncOpOutbox(client, { userId: "u-test", limit: 10, now }),
      ).rejects.toThrow(/sync_op_outbox/);
    });
  });

  describe("cardinality lock", () => {
    it("pins SYNC_OP_OUTBOX_OPS tuple — drift here means a new op landed without updating drainSyncOpOutbox", () => {
      // If a future PR adds an op (e.g. 'upsert') the migration that
      // relaxes the CHECK must also extend SYNC_OP_OUTBOX_OPS, the
      // server-side OP_LOG_TABLE_REGISTRY, the api-client builder,
      // AND drainSyncOpOutbox's narrowing path. Failing this lock
      // forces the author to revisit each.
      expect(SYNC_OP_OUTBOX_OPS).toEqual([
        "insert",
        "update",
        "delete",
        "increment",
      ]);
    });
  });
});
