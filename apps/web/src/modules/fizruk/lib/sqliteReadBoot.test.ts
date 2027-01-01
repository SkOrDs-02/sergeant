import { onHubBus } from "@shared/lib/modules/hubBus";
import {
  __resetInitialPullStateForTests,
  markInitialPullComplete,
} from "../../../core/syncEngine/initialPullState";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetSqliteDb = vi.fn();
const mockMigrate = vi.fn();
const mockRefresh = vi.fn();
const mockBootstrapBodyWeight = vi.fn();
const mockRecordFallback = vi.fn();
const migrationClient = { __label: "mc" };

vi.mock("../../../core/db/sqlite.js", () => ({
  getSqliteDb: () => mockGetSqliteDb(),
}));
vi.mock("./clientMigrate.js", () => ({
  migrateFizruk: (...a: unknown[]) => mockMigrate(...a),
}));
vi.mock("./sqliteReader.js", () => ({
  refreshFizrukSqliteState: (...a: unknown[]) => mockRefresh(...a),
}));
vi.mock("./bodyWeightBootstrap.js", () => ({
  bootstrapBodyWeightFromBiometrics: (...a: unknown[]) =>
    mockBootstrapBodyWeight(...a),
}));
vi.mock("../../../core/observability/dualWriteTelemetry.js", () => ({
  recordReadFallback: (...a: unknown[]) => mockRecordFallback(...a),
}));

import {
  bootFizrukSqliteReadPath,
  __resetFizrukSqliteReadBootForTests,
} from "./sqliteReadBoot";

beforeEach(() => {
  __resetInitialPullStateForTests();
  mockGetSqliteDb.mockReset();
  mockMigrate.mockReset();
  mockRefresh.mockReset();
  mockBootstrapBodyWeight.mockReset();
  mockRecordFallback.mockReset();
  __resetFizrukSqliteReadBootForTests();
  mockGetSqliteDb.mockResolvedValue({
    migrationClient: () => migrationClient,
  });
  mockMigrate.mockResolvedValue(undefined);
  mockRefresh.mockResolvedValue(undefined);
  mockBootstrapBodyWeight.mockResolvedValue(false);
});

describe("bootFizrukSqliteReadPath", () => {
  it("returns false and skips work when userId is null", async () => {
    expect(await bootFizrukSqliteReadPath(null)).toBe(false);
    expect(mockGetSqliteDb).not.toHaveBeenCalled();
  });

  it("не імпортує вагу на чистому пристрої до завершення синхронізації цього акаунта", async ({
    onTestFinished,
  }) => {
    const updated = vi.fn();
    onTestFinished(onHubBus("storageUpdated", updated));
    mockBootstrapBodyWeight.mockResolvedValueOnce(true);
    expect(await bootFizrukSqliteReadPath("u1")).toBe(true);
    expect(mockBootstrapBodyWeight).not.toHaveBeenCalled();
    markInitialPullComplete("u1", migrationClient);
    await vi.waitFor(() =>
      expect(mockBootstrapBodyWeight).toHaveBeenCalledWith(
        migrationClient,
        "u1",
      ),
    );
    await vi.waitFor(() => expect(updated).toHaveBeenCalledTimes(1));
    markInitialPullComplete("u1", {});
    expect(mockBootstrapBodyWeight).toHaveBeenCalledTimes(1);
  });

  it("не переносить імпорт у чужий сеанс", async () => {
    await bootFizrukSqliteReadPath("u1");
    markInitialPullComplete("u2", migrationClient);
    markInitialPullComplete("u1", migrationClient);
    expect(mockBootstrapBodyWeight).not.toHaveBeenCalled();
  });

  it("анонімний журнал не чекає мережі", async () => {
    await bootFizrukSqliteReadPath("local-anon");
    expect(mockBootstrapBodyWeight).toHaveBeenCalledWith(
      migrationClient,
      "local-anon",
    );
  });

  it("runs migrate → refresh and returns true", async () => {
    markInitialPullComplete("u1", migrationClient);
    const ok = await bootFizrukSqliteReadPath("u1");
    expect(ok).toBe(true);
    expect(mockMigrate).toHaveBeenCalledWith(migrationClient);
    expect(mockRefresh).toHaveBeenCalledWith(migrationClient, "u1");
    expect(mockBootstrapBodyWeight).toHaveBeenCalledWith(migrationClient, "u1");
  });

  it("is idempotent — second call returns false", async () => {
    expect(await bootFizrukSqliteReadPath("u1")).toBe(true);
    expect(await bootFizrukSqliteReadPath("u1")).toBe(false);
    expect(mockMigrate).toHaveBeenCalledTimes(1);
  });

  it("falls back and records telemetry when boot throws", async () => {
    mockGetSqliteDb.mockRejectedValue(new Error("no wasm"));
    const ok = await bootFizrukSqliteReadPath("u1");
    expect(ok).toBe(false);
    expect(mockRecordFallback).toHaveBeenCalledWith(
      "fizruk",
      expect.stringContaining("boot-failed"),
    );
  });
});
