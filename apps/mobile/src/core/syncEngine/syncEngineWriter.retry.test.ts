/** Status: Active */
import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import {
  countOutboxByStatus,
  drainSyncOpOutbox,
  markOutboxRejected,
  markOutboxRetry,
  markOutboxSuccess,
  planRetry,
  recoverDeadLetter,
} from "@sergeant/db-schema/sqlite";
import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import { enqueueOutboxUpsert } from "./enqueueOutboxUpsert";
import {
  createSyncEngineWriterRuntime,
  type SyncEngineWriterDeps,
} from "./syncEngineWriter";

const startTime = Date.parse("2026-07-10T08:00:00.000Z");

describe("мобільний відправник з реальною SQLite", () => {
  let db: InstanceType<typeof Database>;
  let client: SqliteMigrationClient;
  let online: boolean;
  let nowMs: number;
  const push = jest.fn<
    ReturnType<SyncEngineWriterDeps["pushDeps"]["push"]>,
    Parameters<SyncEngineWriterDeps["pushDeps"]["push"]>
  >();

  beforeEach(async () => {
    db = new Database(":memory:");
    client = {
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
    await migrateRoutine(client);
    online = true;
    nowMs = startTime;
    push.mockReset();
  });

  afterEach(() => {
    db.close();
  });

  async function enqueue(key: string, userId = "mine") {
    return enqueueOutboxUpsert(client, {
      userId,
      table: "routine_habits",
      op: "insert",
      row: { id: key, user_id: userId, name: key },
      clientTs: new Date(startTime).toISOString(),
      idempotencyKey: key,
    });
  }

  function makeWriter() {
    return createSyncEngineWriterRuntime({
      pushDeps: {
        drain: (options) =>
          drainSyncOpOutbox(client, { ...options, userId: "mine" }),
        push,
        markSuccess: (id) => markOutboxSuccess(client, id),
        markRetry: (id, plan) => markOutboxRetry(client, id, plan),
        markRejected: (id, reason) => markOutboxRejected(client, id, reason),
        planRetry,
        now: () => new Date(nowMs),
        isOnline: () => online,
      },
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
      eventTarget: {
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      },
      getStatus: () => countOutboxByStatus(client),
      recoverDeadLetter: () =>
        recoverDeadLetter(client, { all: true, userId: "mine" }),
      intervalMs: 30_000,
      limit: 100,
      originDeviceId: "mobile-device",
    });
  }

  it("зберігає чергу офлайн, поважає затримку повтору та видаляє лише підтверджений рядок", async () => {
    await enqueue("pending-mine");
    await enqueue("pending-other", "other");
    const writer = makeWriter();
    const rows = db.prepare(
      "SELECT idempotency_key, attempts, next_retry_at FROM sync_op_outbox ORDER BY id",
    );

    online = false;
    await expect(writer.flushNow()).resolves.toMatchObject({ drained: 0 });
    expect(push).not.toHaveBeenCalled();
    expect(rows.all()).toEqual([
      { idempotency_key: "pending-mine", attempts: 0, next_retry_at: null },
      { idempotency_key: "pending-other", attempts: 0, next_retry_at: null },
    ]);

    online = true;
    push.mockRejectedValueOnce(new Error("connection interrupted"));
    await expect(writer.flushNow()).resolves.toMatchObject({
      drained: 1,
      retried: 1,
    });
    expect(rows.all()).toEqual([
      {
        idempotency_key: "pending-mine",
        attempts: 1,
        next_retry_at: "2026-07-10T08:00:01.000Z",
      },
      { idempotency_key: "pending-other", attempts: 0, next_retry_at: null },
    ]);

    nowMs += 999;
    await expect(writer.flushNow()).resolves.toMatchObject({ drained: 0 });
    expect(push).toHaveBeenCalledTimes(1);

    nowMs += 1;
    push.mockResolvedValueOnce({
      accepted: 1,
      last_op_id: 5,
      results: [{ idempotency_key: "pending-mine", status: "duplicate" }],
    });
    await expect(writer.flushNow()).resolves.toMatchObject({
      drained: 1,
      pushed: 1,
    });
    expect(push).toHaveBeenNthCalledWith(
      2,
      [
        expect.objectContaining({
          idempotency_key: "pending-mine",
          row: expect.objectContaining({ user_id: "mine" }),
        }),
      ],
      { originDeviceId: "mobile-device" },
    );
    expect(rows.all()).toEqual([
      { idempotency_key: "pending-other", attempts: 0, next_retry_at: null },
    ]);
  });

  it("відновлює рядок із dead letter лише для активного акаунта", async () => {
    const mine = await enqueue("dead-mine");
    const other = await enqueue("dead-other", "other");
    db.prepare(
      "UPDATE sync_op_outbox SET status = 'dead_letter', attempts = 10",
    ).run();
    push.mockResolvedValueOnce({
      accepted: 1,
      last_op_id: 7,
      results: [{ idempotency_key: "dead-mine", status: "applied" }],
    });

    await expect(makeWriter().recoverAllDeadLetters()).resolves.toEqual({
      recovered: [mine.id],
      skipped: [],
    });
    expect(push).toHaveBeenCalledTimes(1);
    expect(
      db.prepare("SELECT id, status, attempts FROM sync_op_outbox").all(),
    ).toEqual([{ id: other.id, status: "dead_letter", attempts: 10 }]);
  });
});
