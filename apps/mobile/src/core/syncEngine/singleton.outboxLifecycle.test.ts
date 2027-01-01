/** Status: Active */
import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import { enqueueOutboxUpsert } from "./enqueueOutboxUpsert";
import {
  __resetSyncEngineWriterForTests,
  bootSyncEngineReader,
  bootSyncEngineWriter,
} from "./singleton";
import type { SyncEngineWriterDeps } from "./syncEngineWriter";

let db: Database.Database;
let mockSqliteClient: SqliteMigrationClient;
let mockUserId: string | null;
const mockPush = jest.fn<
  ReturnType<SyncEngineWriterDeps["pushDeps"]["push"]>,
  Parameters<SyncEngineWriterDeps["pushDeps"]["push"]>
>();
const mockBreadcrumb = jest.fn();
const mockCaptureError = jest.fn();

jest.mock("@/core/db/sqlite", () => ({
  getSqliteMigrationClient: async () => mockSqliteClient,
}));
jest.mock("@/api/apiClient", () => ({
  apiClient: {
    syncV2: {
      pushV2: (...args: Parameters<typeof mockPush>) => mockPush(...args),
    },
  },
}));
jest.mock("@/auth/authClient", () => ({
  authClient: {
    getSession: async () => ({
      data: mockUserId ? { user: { id: mockUserId } } : null,
    }),
  },
}));
jest.mock("@/lib/observability", () => ({
  addSentryBreadcrumb: (...args: unknown[]) => mockBreadcrumb(...args),
  captureError: (...args: unknown[]) => mockCaptureError(...args),
}));
jest.mock("@react-native-community/netinfo", () => ({
  addEventListener: jest.fn(() => jest.fn()),
}));

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date("2027-01-02T09:00:00.000Z") });
  db = new Database(":memory:");
  mockUserId = "mine";
  mockPush.mockReset();
  mockBreadcrumb.mockClear();
  mockCaptureError.mockClear();
  mockSqliteClient = {
    exec: (sql) => {
      db.exec(sql);
    },
    run: (sql, params) => {
      db.prepare(sql).run(...params);
    },
    all: <Row extends Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = [],
    ) => db.prepare<unknown[], Row>(sql).all(...params),
  };
  await migrateRoutine(mockSqliteClient);
  await bootSyncEngineReader({
    createRuntime: async () => ({
      start: jest.fn(),
      stop: jest.fn(),
      pullOnce: jest.fn().mockResolvedValue({ pulled: 0 }),
    }),
  });
});

afterEach(() => {
  __resetSyncEngineWriterForTests();
  jest.useRealTimers();
  db.close();
});

function queue(key: string, userId = "mine") {
  return enqueueOutboxUpsert(mockSqliteClient, {
    userId,
    table: "routine_habits",
    op: "insert",
    row: { id: key, user_id: userId, name: key },
    clientTs: new Date().toISOString(),
    idempotencyKey: key,
  });
}

it("зберігає рішення щодо кожної операції та повторює лише доступний запис активного акаунта", async () => {
  const retry = await queue("retry");
  const rejected = await queue("rejected");
  const malformed = await queue("malformed");
  const other = await queue("other", "another-account");
  db.prepare("UPDATE sync_op_outbox SET row = ? WHERE id = ?").run(
    "[]",
    malformed.id,
  );

  const writer = await bootSyncEngineWriter();
  if (!writer) throw new Error("writer failed to start");

  mockUserId = null;
  await expect(writer.flushNow()).resolves.toMatchObject({ drained: 0 });
  expect(mockPush).not.toHaveBeenCalled();

  mockUserId = "mine";
  mockPush.mockResolvedValueOnce({
    accepted: 0,
    last_op_id: 0,
    results: [
      { idempotency_key: "retry", status: "retry", reason: "apply_failed" },
      {
        idempotency_key: "rejected",
        status: "rejected",
        reason: "invalid_delta",
      },
    ],
  });
  await expect(writer.flushNow()).resolves.toEqual({
    drained: 2,
    pushed: 0,
    retried: 1,
    rejected: 1,
  });
  expect(mockPush.mock.calls[0]?.[0].map((op) => op.idempotency_key)).toEqual([
    "retry",
    "rejected",
  ]);
  const state = db.prepare<
    [number],
    {
      status: string;
      attempts: number;
      next_retry_at: string | null;
      last_error: string | null;
      reject_reason: string | null;
    }
  >(
    "SELECT status, attempts, next_retry_at, last_error, reject_reason FROM sync_op_outbox WHERE id = ?",
  );
  const pending = state.get(retry.id);
  expect(pending).toMatchObject({
    status: "pending",
    attempts: 1,
    last_error: "server_retry:apply_failed",
  });
  expect(state.get(rejected.id)).toMatchObject({
    status: "rejected",
    reject_reason: "invalid_delta",
  });
  expect(state.get(malformed.id)).toMatchObject({
    status: "quarantined",
    reject_reason: "non_object_payload:array",
  });
  expect(mockBreadcrumb).toHaveBeenCalledWith({
    category: "sync",
    level: "warning",
    message: `sync_op_outbox.quarantine id=${malformed.id} table=routine_habits op=insert reason=non_object_payload:array`,
  });

  await expect(writer.flushNow()).resolves.toMatchObject({ drained: 0 });
  expect(mockPush).toHaveBeenCalledTimes(1);

  if (!pending?.next_retry_at) throw new Error("retry time was not persisted");
  expect(Date.parse(pending.next_retry_at)).toBeGreaterThan(Date.now());
  jest.setSystemTime(new Date(pending.next_retry_at));
  mockPush.mockResolvedValueOnce({
    accepted: 1,
    last_op_id: 31,
    results: [{ idempotency_key: "retry", status: "applied" }],
  });
  await expect(writer.flushNow()).resolves.toMatchObject({ pushed: 1 });
  expect(mockPush.mock.calls[1]?.[0].map((op) => op.idempotency_key)).toEqual([
    "retry",
  ]);
  expect(state.get(retry.id)).toBeUndefined();
  expect(state.get(other.id)).toMatchObject({ status: "pending", attempts: 0 });
  expect(state.get(rejected.id)?.status).toBe("rejected");
  expect(state.get(malformed.id)?.status).toBe("quarantined");
});

it("відправляє чергу, коли SQLite відхиляє очищення застарілих записів", async () => {
  const stale = await queue("stale");
  await queue("pending");
  db.prepare(
    "UPDATE sync_op_outbox SET status = 'rejected', created_at = ? WHERE id = ?",
  ).run("2000-01-02T09:00:00.000Z", stale.id);
  db.exec(`
    CREATE TRIGGER block_retention BEFORE DELETE ON sync_op_outbox
    WHEN OLD.status = 'rejected'
    BEGIN
      SELECT RAISE(ABORT, 'retention blocked');
    END;
  `);
  mockPush.mockResolvedValueOnce({
    accepted: 1,
    last_op_id: 42,
    results: [{ idempotency_key: "pending", status: "applied" }],
  });

  const writer = await bootSyncEngineWriter();
  if (!writer) throw new Error("writer failed to start");

  expect(mockCaptureError).toHaveBeenCalledWith(
    expect.objectContaining({ code: "SQLITE_CONSTRAINT_TRIGGER" }),
    { scope: "sync-outbox-retention" },
  );
  await expect(writer.flushNow()).resolves.toMatchObject({ pushed: 1 });
  expect(mockPush.mock.calls[0]?.[0].map((op) => op.idempotency_key)).toEqual([
    "pending",
  ]);
  expect(
    db.prepare("SELECT idempotency_key, status FROM sync_op_outbox").all(),
  ).toEqual([{ idempotency_key: "stale", status: "rejected" }]);
});

it("повторює операцію з тим самим ключем, якщо записати підтвердження в SQLite не вдалося", async () => {
  await queue("awaiting-ack");
  db.exec(`
    CREATE TRIGGER block_ack BEFORE DELETE ON sync_op_outbox
    WHEN OLD.idempotency_key = 'awaiting-ack'
    BEGIN
      SELECT RAISE(ABORT, 'ack write blocked');
    END;
  `);
  mockPush
    .mockResolvedValueOnce({
      accepted: 1,
      last_op_id: 57,
      results: [{ idempotency_key: "awaiting-ack", status: "applied" }],
    })
    .mockResolvedValueOnce({
      accepted: 1,
      last_op_id: 57,
      results: [{ idempotency_key: "awaiting-ack", status: "duplicate" }],
    });

  const writer = await bootSyncEngineWriter();
  if (!writer) throw new Error("writer failed to start");

  // Перший періодичний push спрацьовує в межах 24–36 секунд.
  await jest.advanceTimersByTimeAsync(36_000);
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockCaptureError.mock.calls).toEqual([
    [
      expect.objectContaining({ code: "SQLITE_CONSTRAINT_TRIGGER" }),
      { scope: "sync-v2-push-tick" },
    ],
  ]);
  expect(
    db.prepare("SELECT idempotency_key, status FROM sync_op_outbox").all(),
  ).toEqual([{ idempotency_key: "awaiting-ack", status: "pending" }]);

  db.exec("DROP TRIGGER block_ack");
  await expect(writer.flushNow()).resolves.toMatchObject({ pushed: 1 });
  expect(mockPush).toHaveBeenCalledTimes(2);
  expect(mockPush.mock.calls[1]?.[0]).toEqual(mockPush.mock.calls[0]?.[0]);
  expect(db.prepare("SELECT id FROM sync_op_outbox").all()).toEqual([]);
});
