/** Status: Active */
import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import {
  __resetSyncEngineWriterForTests,
  bootSyncEngineReader,
} from "./singleton";
import { readPullSinceCursor, writePullSinceCursor } from "./syncOpCursor";

let mockSqliteClient: SqliteMigrationClient;
const mockReadBearerToken = jest.fn<Promise<string | null>, []>();
const mockGetSession = jest.fn<
  Promise<{ data: { user: { id: string } } | null }>,
  []
>();
const mockPull = jest.fn();

jest.mock("@/core/db/sqlite", () => ({
  getSqliteMigrationClient: async () => mockSqliteClient,
}));
jest.mock("@/api/apiClient", () => ({
  readBearerToken: () => mockReadBearerToken(),
  apiClient: { syncV2: { pullV2: (...args: unknown[]) => mockPull(...args) } },
}));
jest.mock("@/auth/authClient", () => ({
  authClient: { getSession: () => mockGetSession() },
}));
jest.mock("@/lib/observability", () => ({
  captureError: jest.fn(),
}));

it.each([
  { label: "немає локального токена", token: null, sessionChecks: 0 },
  {
    label: "локальний токен є, але сесія завершилася",
    token: "old-session",
    sessionChecks: 1,
  },
])("очікує на дійсну сесію, якщо $label", async ({ token, sessionChecks }) => {
  jest.useFakeTimers();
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
  mockReadBearerToken.mockReset().mockResolvedValue(token);
  mockGetSession.mockReset().mockResolvedValue({ data: null });
  mockPull.mockReset().mockResolvedValue({ ops: [], next_cursor: null });

  try {
    await migrateRoutine(mockSqliteClient);
    await writePullSinceCursor(mockSqliteClient, "old-account", 90);
    await writePullSinceCursor(mockSqliteClient, "next-account", 18);

    const reader = await bootSyncEngineReader();
    if (!reader) throw new Error("reader failed to start");

    await jest.advanceTimersByTimeAsync(0);
    expect(mockGetSession).toHaveBeenCalledTimes(sessionChecks);
    expect(mockPull).not.toHaveBeenCalled();
    await expect(
      readPullSinceCursor(mockSqliteClient, "old-account"),
    ).resolves.toBe(90);

    mockReadBearerToken.mockResolvedValue("next-session");
    mockGetSession.mockResolvedValue({
      data: { user: { id: "next-account" } },
    });
    await expect(reader.pullOnce()).resolves.toMatchObject({
      pulled: 0,
      lastOpId: 18,
    });
    expect(mockPull).toHaveBeenCalledTimes(1);
    expect(mockPull).toHaveBeenCalledWith(18, {
      limit: 100,
      originDeviceId: expect.any(String),
    });
    await expect(
      readPullSinceCursor(mockSqliteClient, "old-account"),
    ).resolves.toBe(90);
  } finally {
    __resetSyncEngineWriterForTests();
    jest.useRealTimers();
    db.close();
  }
});
