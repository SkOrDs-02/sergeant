/** Status: Active */
import Database from "better-sqlite3";
import { AppState, type AppStateStatus } from "react-native";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import { enqueueOutboxUpsert } from "./enqueueOutboxUpsert";
import {
  __resetSyncEngineWriterForTests,
  bootSyncEngineReader,
  bootSyncEngineWriter,
} from "./singleton";

let db: Database.Database;
let mockSqliteClient: SqliteMigrationClient;
const mockPull = jest.fn();
const mockPush = jest.fn();
const mockCaptureError = jest.fn();

jest.mock("@/core/db/sqlite", () => ({
  getSqliteMigrationClient: async () => mockSqliteClient,
  withSqlitePullTransaction: (
    apply: (client: SqliteMigrationClient) => Promise<void>,
  ) => apply(mockSqliteClient),
}));
jest.mock("@/api/apiClient", () => ({
  readBearerToken: async () => "active-session",
  apiClient: {
    syncV2: {
      pushV2: (...args: unknown[]) => mockPush(...args),
      pullV2: (...args: unknown[]) => mockPull(...args),
    },
  },
}));
jest.mock("@/auth/authClient", () => ({
  authClient: { getSession: async () => ({ data: { user: { id: "mine" } } }) },
}));
jest.mock("@/lib/observability", () => ({
  addSentryBreadcrumb: jest.fn(),
  captureError: (...args: unknown[]) => mockCaptureError(...args),
}));
jest.mock("@react-native-community/netinfo", () => ({
  addEventListener: jest.fn(() => jest.fn()),
}));

beforeEach(async () => {
  mockPull.mockReset();
  mockPush.mockReset();
  mockCaptureError.mockReset();
  db = new Database(":memory:");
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
});

afterEach(() => {
  __resetSyncEngineWriterForTests();
  jest.restoreAllMocks();
  db.close();
});

it("обробляє відмову pull після доставки й дає читачеві знову синхронізуватися", async () => {
  const error = new Error("follow-up pull unavailable");
  const empty = { ops: [], next_cursor: null };
  mockPull
    .mockResolvedValueOnce(empty)
    .mockRejectedValueOnce(error)
    .mockResolvedValueOnce(empty);
  mockPush.mockResolvedValue({
    accepted: 1,
    last_op_id: 1,
    results: [{ idempotency_key: "queued", status: "applied" }],
  });

  await enqueueOutboxUpsert(mockSqliteClient, {
    userId: "mine",
    table: "routine_habits",
    op: "insert",
    row: { id: "habit-1", user_id: "mine", name: "Run" },
    clientTs: "2026-07-10T08:00:00.000Z",
    idempotencyKey: "queued",
  });

  const reader = await bootSyncEngineReader();
  if (!reader) throw new Error("reader failed to start");
  await reader.pullOnce();
  const writer = await bootSyncEngineWriter();
  if (!writer) throw new Error("writer failed to start");

  await expect(writer.flushNow()).resolves.toMatchObject({ pushed: 1 });
  // Даємо фоновому pull завершитися, зокрема обробці його Promise.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(mockPull).toHaveBeenCalledTimes(2);
  expect(mockCaptureError.mock.calls).toEqual([
    [error, { scope: "sync-v2-pull-tick" }],
  ]);
  expect(db.prepare("SELECT id FROM sync_op_outbox").all()).toEqual([]);

  await expect(reader.pullOnce()).resolves.toMatchObject({ pulled: 0 });
  await expect(writer.flushNow()).resolves.toMatchObject({ pushed: 0 });
  expect(mockPull).toHaveBeenCalledTimes(3);
  expect(mockPush).toHaveBeenCalledTimes(1);
});

it("читає зміни після повернення на передній план і відписується при зупинці", async () => {
  const listeners = new Set<(state: AppStateStatus) => void>();
  const listen = jest
    .spyOn(AppState, "addEventListener")
    .mockImplementation((event, callback) => {
      if (event === "change") listeners.add(callback);
      return {
        remove: () => {
          listeners.delete(callback);
        },
      };
    });
  const emit = (state: AppStateStatus) => {
    for (const callback of listeners) callback(state);
  };
  mockPull
    .mockResolvedValueOnce({ ops: [], next_cursor: null })
    .mockResolvedValueOnce({
      ops: [
        {
          id: 18,
          table: "routine_habits",
          op: "insert",
          row: { id: "remote-habit", user_id: "mine", name: "Morning run" },
          client_ts: "2026-07-10T08:00:00.000Z",
          server_ts: "2026-07-10T08:00:01.000Z",
          origin_device_id: "other-device",
        },
      ],
      next_cursor: null,
    })
    .mockResolvedValue({ ops: [], next_cursor: null });

  const reader = await bootSyncEngineReader();
  if (!reader) throw new Error("reader failed to start");
  await reader.pullOnce();

  expect(listen).toHaveBeenCalledWith("change", expect.any(Function));

  emit("inactive");
  emit("background");
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(mockPull).toHaveBeenCalledTimes(1);

  emit("active");
  emit("active");
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(mockPull.mock.calls.map(([since]) => since)).toEqual([0, 0]);
  expect(db.prepare("SELECT id, name FROM routine_habits").all()).toEqual([
    { id: "remote-habit", name: "Morning run" },
  ]);

  emit("background");
  emit("active");
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(mockPull.mock.calls.map(([since]) => since)).toEqual([0, 0, 18]);

  const activeSubscriptions = listeners.size;
  reader.stop();
  expect(listeners.size).toBe(activeSubscriptions - 1);
  emit("active");
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(mockPull).toHaveBeenCalledTimes(3);
});
