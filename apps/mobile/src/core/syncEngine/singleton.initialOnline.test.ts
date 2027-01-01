/** Status: Active */
import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import { enqueueOutboxUpsert } from "./enqueueOutboxUpsert";
import type { NetInfoLike } from "./netInfoEventTarget";
import {
  __resetSyncEngineWriterForTests,
  bootSyncEngineReader,
  bootSyncEngineWriter,
} from "./singleton";

let mockSqliteClient: SqliteMigrationClient;
let mockNetworkListener: Parameters<NetInfoLike["addEventListener"]>[0];
const mockPush = jest.fn();

jest.mock("@/core/db/sqlite", () => ({
  getSqliteMigrationClient: async () => mockSqliteClient,
}));
jest.mock("@/api/apiClient", () => ({
  apiClient: { syncV2: { pushV2: (...args: unknown[]) => mockPush(...args) } },
}));
jest.mock("@/auth/authClient", () => ({
  authClient: { getSession: async () => ({ data: { user: { id: "mine" } } }) },
}));
jest.mock("@/lib/observability", () => ({
  addSentryBreadcrumb: jest.fn(),
  captureError: jest.fn(),
}));
jest.mock("@react-native-community/netinfo", () => ({
  addEventListener: (listen: typeof mockNetworkListener) => {
    mockNetworkListener = listen;
    return jest.fn();
  },
}));

it.each([
  ["перший знімок підтверджує доступ до інтернету", []],
  [
    "доступ до інтернету з’являється після підключення до Wi-Fi",
    [{ isConnected: true, isInternetReachable: false }],
  ],
] as const)("відправляє збережену чергу, коли %s", async (_, initialStates) => {
  jest.useFakeTimers({
    doNotFake: ["setImmediate", "clearImmediate", "nextTick"],
  });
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
  mockPush.mockReset().mockResolvedValue({
    accepted: 1,
    last_op_id: 1,
    results: [{ idempotency_key: "queued", status: "applied" }],
  });

  try {
    await migrateRoutine(mockSqliteClient);
    await enqueueOutboxUpsert(mockSqliteClient, {
      userId: "mine",
      table: "routine_habits",
      op: "insert",
      row: { id: "habit-1", user_id: "mine" },
      clientTs: "2026-07-10T08:00:00.000Z",
      idempotencyKey: "queued",
    });
    await bootSyncEngineReader({
      createRuntime: async () => ({
        start: jest.fn(),
        stop: jest.fn(),
        pullOnce: jest.fn().mockResolvedValue({ pulled: 0 }),
      }),
    });
    const writer = await bootSyncEngineWriter();
    if (!writer) throw new Error("writer failed to start");

    for (const state of initialStates) mockNetworkListener(state);
    expect(mockPush).not.toHaveBeenCalled();
    await expect(writer.getStatus("mine")).resolves.toMatchObject({
      pending: 1,
    });

    mockNetworkListener({ isConnected: true, isInternetReachable: true });
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(mockPush).toHaveBeenCalledTimes(1);
    await expect(writer.getStatus("mine")).resolves.toMatchObject({
      pending: 0,
    });
  } finally {
    __resetSyncEngineWriterForTests();
    jest.useRealTimers();
    db.close();
  }
});
