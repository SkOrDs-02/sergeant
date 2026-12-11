/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";

const sqlite = vi.hoisted(() => ({
  activeUserId: null as string | null,
  getSqliteDb: vi.fn(),
}));
vi.mock("../db/sqlite.js", () => ({
  readActiveSqliteUserId: () => sqlite.activeUserId,
  getSqliteDb: () => sqlite.getSqliteDb(),
}));

const preflight = vi.fn<() => Promise<"empty" | "probe">>();
const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock("../observability/sentry", () => sentry);

vi.mock("./anonymousPartitionPreflight.js", () => ({
  preflightAnonymousRows: () => preflight(),
}));

import {
  AnonPartitionStaleCleanError,
  peekAnonymousPartition,
  reportStaleClean,
} from "./anonPartitionShadow";
import {
  __resetAnonPartitionStateForTests,
  markAnonPartitionCleanIfUnchanged,
  markAnonPartitionDirty,
  readAnonPartitionState,
} from "./anonPartitionState";

beforeEach(() => {
  localStorage.clear();
  __resetAnonPartitionStateForTests();
  preflight.mockReset();
  sqlite.activeUserId = null;
  sqlite.getSqliteDb.mockReset();
  sqlite.getSqliteDb.mockResolvedValue({
    vfs: "opfs-sahpool",
    migrationClient: () => ({}),
  });
  sentry.captureException.mockReset();
});

describe("peekAnonymousPartition", () => {
  it("marks clean when the anonymous partition is proven empty", async () => {
    preflight.mockResolvedValue("empty");
    await peekAnonymousPartition();
    expect(readAnonPartitionState()).toBe("clean");
  });

  it("cleans a DIRTY left by schema migrations once the preflight proves emptiness", async () => {
    markAnonPartitionDirty();
    preflight.mockResolvedValue("empty");
    await peekAnonymousPartition();
    expect(readAnonPartitionState()).toBe("clean");
  });

  it("leaves the state alone when rows may exist", async () => {
    markAnonPartitionDirty();
    preflight.mockResolvedValue("probe");
    await peekAnonymousPartition();
    expect(readAnonPartitionState()).toBe("dirty");
  });

  it("does not clean when an anonymous write lands during the peek", async () => {
    preflight.mockImplementation(async () => {
      markAnonPartitionDirty();
      return "empty";
    });
    await peekAnonymousPartition();
    expect(readAnonPartitionState()).toBe("dirty");
  });

  it("never peeks into an account partition", async () => {
    sqlite.activeUserId = "user-1";
    preflight.mockResolvedValue("empty");
    await peekAnonymousPartition();
    expect(sqlite.getSqliteDb).not.toHaveBeenCalled();
    expect(readAnonPartitionState()).toBe("unknown");
  });

  it("drops the proof when sign-in switched the partition mid-peek", async () => {
    preflight.mockImplementation(async () => {
      sqlite.activeUserId = "user-1";
      return "empty";
    });
    await peekAnonymousPartition();
    expect(readAnonPartitionState()).toBe("unknown");
  });

  it("does not trust an empty in-memory database (follower tab)", async () => {
    sqlite.getSqliteDb.mockResolvedValue({
      vfs: "memory",
      migrationClient: () => ({}),
    });
    preflight.mockResolvedValue("empty");
    await peekAnonymousPartition();
    expect(preflight).not.toHaveBeenCalled();
    expect(readAnonPartitionState()).toBe("unknown");
  });

  it("skips the database entirely when the flag is already clean", async () => {
    markAnonPartitionCleanIfUnchanged(null);
    await peekAnonymousPartition();
    expect(sqlite.getSqliteDb).not.toHaveBeenCalled();
  });

  it("swallows failures", async () => {
    sqlite.getSqliteDb.mockRejectedValue(new Error("opfs"));
    await expect(peekAnonymousPartition()).resolves.toBeUndefined();
    expect(readAnonPartitionState()).toBe("unknown");
  });
});

describe("reportStaleClean", () => {
  it("reports a clean token followed by found rows, with the stale-clean tags", () => {
    reportStaleClean(`clean:${Date.now()}:n`, 2);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
    const [error, ctx] = sentry.captureException.mock.calls[0] ?? [];
    expect(error).toBeInstanceOf(AnonPartitionStaleCleanError);
    expect(ctx).toMatchObject({
      tags: { area: "anon-gate", shadow: "stale-clean" },
    });
  });

  it("reports a stale (>7d) clean token too: it leads to the full path", () => {
    reportStaleClean(`clean:${Date.now() - 9 * 86_400_000}:n`, 1);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["clean token, no rows", `clean:${Date.now()}:n`, 0],
    ["dirty token with rows", "dirty:n", 3],
    ["no token with rows", null, 3],
  ])("stays silent for %s", (_name, token, rows) => {
    reportStaleClean(token, rows);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});
