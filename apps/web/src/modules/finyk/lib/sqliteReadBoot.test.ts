import { describe, it, expect, beforeEach, vi } from "vitest";

const migrateFinyk = vi.fn(async (..._a: unknown[]) => {});
const refreshFinykSqliteState = vi.fn(async (..._a: unknown[]) => {
  calls.push("refresh");
});
const recordReadFallback = vi.fn();
const calls: string[] = [];
const runTxNotesImportStep = vi.fn(async (..._a: unknown[]) => {
  calls.push("notes-import");
  return undefined;
});
const runTxNotesRequeueStep = vi.fn(async (..._a: unknown[]) => {
  calls.push("notes-requeue");
  return undefined;
});
const migrationClient = { run: vi.fn() };
const getSqliteDb = vi.fn(async () => ({
  migrationClient: () => migrationClient,
}));

vi.mock("../../../core/db/sqlite.js", () => ({
  getSqliteDb: () => getSqliteDb(),
}));
vi.mock("./clientMigrate.js", () => ({
  migrateFinyk: (...a: unknown[]) => migrateFinyk(...a),
}));
vi.mock("./sqliteReader.js", () => ({
  refreshFinykSqliteState: (...a: unknown[]) => refreshFinykSqliteState(...a),
}));
vi.mock("./txNotesBoot.js", () => ({
  runTxNotesImportStep: (...a: unknown[]) => runTxNotesImportStep(...a),
  runTxNotesRequeueStep: (...a: unknown[]) => runTxNotesRequeueStep(...a),
}));
vi.mock("../../../core/observability/dualWriteTelemetry.js", () => ({
  recordReadFallback: (...a: unknown[]) => recordReadFallback(...a),
}));

import * as sentry from "../../../core/observability/sentry.js";
import { __resetFinykBootFailureReportsForTests } from "./reportBootFailure.js";
import {
  bootFinykSqliteReadPath,
  __resetFinykSqliteReadBootForTests,
} from "./sqliteReadBoot";

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  __resetFinykSqliteReadBootForTests();
});

describe("bootFinykSqliteReadPath", () => {
  it("returns false and skips when userId is null", async () => {
    const ok = await bootFinykSqliteReadPath(null);
    expect(ok).toBe(false);
    expect(getSqliteDb).not.toHaveBeenCalled();
  });

  it("migrates, warms the cache and returns true", async () => {
    const ok = await bootFinykSqliteReadPath("u1");
    expect(ok).toBe(true);
    expect(migrateFinyk).toHaveBeenCalledWith(migrationClient);
    expect(refreshFinykSqliteState).toHaveBeenCalledWith(migrationClient, "u1");
  });

  it("is idempotent — a second call no-ops after a successful boot", async () => {
    await bootFinykSqliteReadPath("u1");
    migrateFinyk.mockClear();
    const second = await bootFinykSqliteReadPath("u1");
    expect(second).toBe(false);
    expect(migrateFinyk).not.toHaveBeenCalled();
  });

  it("falls back to LS and records telemetry when boot throws", async () => {
    refreshFinykSqliteState.mockRejectedValueOnce(new Error("db gone"));
    const ok = await bootFinykSqliteReadPath("u1");
    expect(ok).toBe(false);
    expect(recordReadFallback).toHaveBeenCalledWith(
      "finyk",
      expect.stringContaining("boot-failed"),
    );
  });

  it("про збій буту повідомляє в Sentry", async () => {
    __resetFinykBootFailureReportsForTests();
    const capture = vi
      .spyOn(sentry, "captureExceptionWhenReady")
      .mockImplementation(() => {});
    refreshFinykSqliteState.mockRejectedValueOnce(new Error("db gone"));
    await bootFinykSqliteReadPath("u1");
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ message: "db gone" }),
      expect.objectContaining({
        tags: expect.objectContaining({ "finyk.boot.failed": "sqlite-read" }),
      }),
    );
    capture.mockRestore();
  });

  it("перелиття LS іде ДО першого refresh (data-27), інакше кеш затре слот порожнім; перепостановка - ПІСЛЯ, щоб не гальмувати публікацію кешу", async () => {
    await bootFinykSqliteReadPath("u1");
    expect(runTxNotesImportStep).toHaveBeenCalledWith(
      migrationClient,
      "u1",
      expect.any(String),
    );
    expect(runTxNotesRequeueStep).toHaveBeenCalledWith(migrationClient, "u1");
    expect(calls).toEqual(["notes-import", "refresh", "notes-requeue"]);
  });

  it("кроки нотаток самі гасять свої збої, тож прогрів завершується", async () => {
    const ok = await bootFinykSqliteReadPath("u1");
    expect(ok).toBe(true);
    expect(refreshFinykSqliteState).toHaveBeenCalledTimes(1);
  });

  it("бут не чекає перепостановку: зависла перепостановка не відсуває завершення прогріву", async () => {
    runTxNotesRequeueStep.mockImplementationOnce(() => new Promise(() => {}));
    await expect(bootFinykSqliteReadPath("u1")).resolves.toBe(true);
  });
});
