// @vitest-environment jsdom
// Status: Active

import Database from "better-sqlite3";
import type { SyncV2PushOp, SyncV2PushResponse } from "@sergeant/api-client";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { enqueueOutboxUpsert } from "./enqueueOutboxUpsert";
import { ensureOutboxSchema } from "./outboxSchema";
import {
  __resetSyncEngineWriterForTests,
  bootSyncEngineWriter,
} from "./singleton";

const SENT_TS = "2026-11-21T12:01:30.000Z";
const STORED_TS = "2026-11-21T12:00:00.000Z";
const NEWER_TS = "2026-11-21T12:02:00.000Z";
const KEY_A = "00000000-0000-4000-8000-000000000001";
const KEY_B = "00000000-0000-4000-8000-000000000002";

function createPartition(userId: string) {
  const db = new Database(":memory:");
  const client: SqliteMigrationClient = {
    exec: (sql) => {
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
  return {
    db,
    userId,
    client,
    handle: { migrationClient: () => client },
  };
}

type Partition = ReturnType<typeof createPartition>;
let active: Partition;
const pushV2 = vi.fn<(ops: SyncV2PushOp[]) => Promise<SyncV2PushResponse>>();
const pullV2 = vi.fn(async () => ({ ops: [], next_cursor: null }));

vi.mock("../auth/authClient", () => ({
  getSession: async () => ({
    data: { user: { id: active.userId } },
    error: null,
  }),
}));
vi.mock("../db/sqlite", () => ({
  getSqliteDb: async () => active.handle,
  readActiveSqliteUserId: () => active.userId,
}));
vi.mock("@shared/api", () => ({
  apiClient: {
    syncV2: {
      pushV2: (ops: SyncV2PushOp[]) => pushV2(ops),
      pullV2: () => pullV2(),
    },
  },
}));

async function seed(
  partition: Partition,
  idempotencyKey: string,
  habitId = "habit-1",
) {
  const { client, userId } = partition;
  await ensureOutboxSchema(client);
  await client.run(
    "INSERT INTO routine_habits (id, user_id, name, updated_at) VALUES (?, ?, ?, ?)",
    [habitId, userId, "Вода", SENT_TS],
  );
  await enqueueOutboxUpsert(client, {
    userId,
    table: "routine_habits",
    op: "update",
    row: { id: habitId, user_id: userId, name: "Вода", updated_at: SENT_TS },
    idempotencyKey,
    clientTs: SENT_TS,
  });
}

function outbox({ db }: Partition) {
  return db
    .prepare(
      "SELECT id, idempotency_key, status FROM sync_op_outbox ORDER BY id",
    )
    .all();
}

function habit({ db }: Partition) {
  return db
    .prepare("SELECT name, updated_at FROM routine_habits WHERE id = 'habit-1'")
    .get();
}

function receipt(
  key: string,
  status: "applied" | "duplicate",
  clientTs?: string,
): SyncV2PushResponse {
  return {
    accepted: status === "applied" ? 1 : 0,
    last_op_id: 7,
    results: [
      {
        status,
        idempotency_key: key,
        ...(clientTs === undefined ? {} : { client_ts: clientTs }),
      },
    ],
  };
}

async function bootWriter() {
  const runtime = await bootSyncEngineWriter();
  if (!runtime) throw new Error("sync writer failed to boot");
  await runtime.flushNow();
  return runtime;
}

describe("sync writer підтверджує операції в партиції, з якої вони надійшли", () => {
  let first: Partition;
  let second: Partition;

  beforeEach(() => {
    __resetSyncEngineWriterForTests();
    pushV2.mockReset();
    pullV2.mockClear();
    first = createPartition("qa-original");
    second = createPartition("qa-other");
    active = first;
  });

  afterEach(() => {
    __resetSyncEngineWriterForTests();
    first.db.close();
    second.db.close();
  });

  it.each(["applied", "duplicate"] as const)(
    "запізніле підтвердження %s оновлює лише початковий SQLite-файл",
    async (status) => {
      const writer = await bootWriter();
      await seed(first, KEY_A);
      await seed(second, KEY_B);
      expect(outbox(first)).toEqual([
        { id: 1, idempotency_key: KEY_A, status: "pending" },
      ]);
      expect(outbox(second)).toEqual([
        { id: 1, idempotency_key: KEY_B, status: "pending" },
      ]);

      let respond!: (response: SyncV2PushResponse) => void;
      pushV2.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            respond = resolve;
          }),
      );
      const inFlight = writer.flushNow();
      await vi.waitFor(() => expect(pushV2).toHaveBeenCalledOnce());
      active = second;
      respond(receipt(KEY_A, status, STORED_TS));
      expect(await inFlight).toMatchObject({
        drained: 1,
        pushed: 1,
        retried: 0,
      });

      expect(habit(first)).toEqual({ name: "Вода", updated_at: STORED_TS });
      expect(outbox(first)).toEqual([]);
      expect(habit(second)).toEqual({ name: "Вода", updated_at: SENT_TS });
      expect(outbox(second)).toEqual([
        { id: 1, idempotency_key: KEY_B, status: "pending" },
      ]);

      pushV2.mockResolvedValueOnce(receipt(KEY_B, "applied"));
      expect(await writer.flushNow()).toMatchObject({ drained: 1, pushed: 1 });
      expect(
        pushV2.mock.calls.map(([ops]) => ops.map((op) => op.idempotency_key)),
      ).toEqual([[KEY_A], [KEY_B]]);
      expect(habit(second)).toEqual({ name: "Вода", updated_at: SENT_TS });
      expect(outbox(second)).toEqual([]);
    },
  );

  it("зберігає новішу локальну правку й підтверджує стару операцію", async () => {
    const writer = await bootWriter();
    await seed(first, KEY_A);
    pushV2.mockImplementationOnce(async () => {
      first.db
        .prepare("UPDATE routine_habits SET name = ?, updated_at = ?")
        .run("Чай", NEWER_TS);
      return receipt(KEY_A, "applied", STORED_TS);
    });

    expect(await writer.flushNow()).toMatchObject({ pushed: 1 });
    expect(habit(first)).toEqual({ name: "Чай", updated_at: NEWER_TS });
    expect(outbox(first)).toEqual([]);
  });

  it("розбирає змішані відповіді за ключами після перемикання партиції", async () => {
    const writer = await bootWriter();
    const retryKey = "00000000-0000-4000-8000-000000000003";
    const rejectedKey = "00000000-0000-4000-8000-000000000004";
    await seed(first, KEY_A);
    await seed(first, retryKey, "habit-2");
    await seed(first, rejectedKey, "habit-3");
    await seed(second, KEY_B);
    await seed(second, "00000000-0000-4000-8000-000000000005", "habit-2");
    await seed(second, "00000000-0000-4000-8000-000000000006", "habit-3");
    const otherQueue = outbox(second);

    pushV2.mockImplementationOnce(async () => {
      active = second;
      return {
        accepted: 1,
        last_op_id: 7,
        results: [
          {
            idempotency_key: rejectedKey,
            status: "rejected",
            reason: "lww_conflict",
          },
          { idempotency_key: KEY_A, status: "applied", client_ts: STORED_TS },
          {
            idempotency_key: retryKey,
            status: "retry",
            reason: "lock_timeout",
          },
        ],
      };
    });

    expect(await writer.flushNow()).toMatchObject({
      drained: 3,
      pushed: 1,
      retried: 1,
      rejected: 1,
    });
    expect(
      first.db
        .prepare(
          "SELECT id, idempotency_key, status, attempts, last_error, reject_reason FROM sync_op_outbox ORDER BY id",
        )
        .all(),
    ).toEqual([
      {
        id: 2,
        idempotency_key: retryKey,
        status: "pending",
        attempts: 1,
        last_error: "server_retry:lock_timeout",
        reject_reason: null,
      },
      {
        id: 3,
        idempotency_key: rejectedKey,
        status: "rejected",
        attempts: 0,
        last_error: null,
        reject_reason: "lww_conflict",
      },
    ]);
    expect(habit(first)).toEqual({ name: "Вода", updated_at: STORED_TS });
    expect(outbox(second)).toEqual(otherQueue);
    expect(habit(second)).toEqual({ name: "Вода", updated_at: SENT_TS });
  });

  it("після збою запису мітки повторює операцію з тим самим ключем", async () => {
    const writer = await bootWriter();
    await seed(first, KEY_A);
    first.db.exec(`
      CREATE TRIGGER reject_stamp BEFORE UPDATE OF updated_at ON routine_habits
      BEGIN SELECT RAISE(ABORT, 'stamp write blocked'); END
    `);
    pushV2.mockResolvedValueOnce(receipt(KEY_A, "applied", STORED_TS));

    await expect(writer.flushNow()).rejects.toThrow("stamp write blocked");
    expect(habit(first)).toEqual({ name: "Вода", updated_at: SENT_TS });
    expect(outbox(first)).toEqual([
      { id: 1, idempotency_key: KEY_A, status: "pending" },
    ]);

    first.db.exec("DROP TRIGGER reject_stamp");
    pushV2.mockResolvedValueOnce(receipt(KEY_A, "duplicate", STORED_TS));
    expect(await writer.flushNow()).toMatchObject({ drained: 1, pushed: 1 });
    expect(
      pushV2.mock.calls.map(([ops]) => ops.map((op) => op.idempotency_key)),
    ).toEqual([[KEY_A], [KEY_A]]);
    expect(habit(first)).toEqual({ name: "Вода", updated_at: STORED_TS });
    expect(outbox(first)).toEqual([]);
  });
});
