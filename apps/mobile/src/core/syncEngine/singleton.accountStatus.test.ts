/** Status: Active */
import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import { enqueueOutboxUpsert } from "./enqueueOutboxUpsert";
import {
  __resetSyncEngineWriterForTests,
  bootSyncEngineWriter,
} from "./singleton";

let mockSqliteClient: SqliteMigrationClient;
let mockSessionUser: string | null = "account-a";

jest.mock("@/core/db/sqlite", () => ({
  getSqliteMigrationClient: async () => mockSqliteClient,
}));
jest.mock("@/api/apiClient", () => ({
  apiClient: { syncV2: { pushV2: jest.fn() } },
}));
jest.mock("@/auth/authClient", () => ({
  authClient: {
    getSession: async () => ({
      data: mockSessionUser ? { user: { id: mockSessionUser } } : null,
    }),
  },
}));
jest.mock("@/lib/observability", () => ({
  addSentryBreadcrumb: jest.fn(),
  captureError: jest.fn(),
}));
jest.mock("@react-native-community/netinfo", () => ({
  addEventListener: (listen: (state: { isConnected: boolean }) => void) => {
    listen({ isConnected: false });
    return jest.fn();
  },
}));

it("рахує відкладені записи окремо та відновлює чергу лише активної сесії", async () => {
  const db = new Database(":memory:");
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
  try {
    await migrateRoutine(mockSqliteClient);
    const writer = await bootSyncEngineWriter();
    if (!writer) throw new Error("writer failed to start");

    async function queue(userId: string, key: string) {
      const { id } = await enqueueOutboxUpsert(mockSqliteClient, {
        userId,
        table: "routine_habits",
        op: "insert",
        row: { id: key, user_id: userId },
        clientTs: "2026-07-10T08:00:00.000Z",
        idempotencyKey: key,
      });
      return id;
    }

    const deferred = await queue("account-a", "waiting");
    const deadA = await queue("account-a", "dead-a");
    const deadB = await queue("account-b", "dead-b");
    const rejectB = await queue("account-b", "rejected-b");
    db.prepare("UPDATE sync_op_outbox SET next_retry_at = ? WHERE id = ?").run(
      "2099-07-10T08:00:00.000Z",
      deferred,
    );
    db.prepare(
      "UPDATE sync_op_outbox SET status = 'dead_letter', attempts = 10 WHERE id IN (?, ?)",
    ).run(deadA, deadB);
    db.prepare(
      "UPDATE sync_op_outbox SET status = 'rejected' WHERE id = ?",
    ).run(rejectB);

    await expect(writer.getStatus("account-a")).resolves.toEqual({
      pending: 1,
      dead_letter: 1,
      rejected: 0,
      quarantined: 0,
    });
    await expect(writer.getStatus("account-b")).resolves.toEqual({
      pending: 0,
      dead_letter: 1,
      rejected: 1,
      quarantined: 0,
    });
    mockSessionUser = null;
    await expect(writer.recoverAllDeadLetters()).resolves.toEqual({
      recovered: [],
      skipped: [],
    });
    mockSessionUser = "account-b";
    await expect(writer.recoverAllDeadLetters()).resolves.toEqual({
      recovered: [deadB],
      skipped: [],
    });
    expect(
      db
        .prepare("SELECT id, status, attempts FROM sync_op_outbox ORDER BY id")
        .all(),
    ).toEqual([
      { id: deferred, status: "pending", attempts: 0 },
      { id: deadA, status: "dead_letter", attempts: 10 },
      { id: deadB, status: "pending", attempts: 0 },
      { id: rejectB, status: "rejected", attempts: 0 },
    ]);
  } finally {
    __resetSyncEngineWriterForTests();
    db.close();
  }
});
