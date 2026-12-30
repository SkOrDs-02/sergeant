/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";

const bootReader = vi.fn(async () => ({ pullOnce: vi.fn() }));
const bootWriter = vi.fn(async () => ({ flushNow: vi.fn() }));
const switchSqliteUser = vi.fn(async () => {});
const repairOutbox = vi.fn(async (_userId: string) => {});
// Порядок викликів між модулями: партиція мусить перемкнутись ДО boot-у,
// інакше тік синку покладе серверні рядки в анонімну базу.
const bootOrder: string[] = [];

vi.mock("./anonymousOutboxRepair.js", () => ({
  repairStuckOutboxForUser: (userId: string) => {
    bootOrder.push("repair");
    return repairOutbox(userId);
  },
}));
vi.mock("../syncEngine/singleton.js", () => ({
  bootSyncEngineReader: () => {
    bootOrder.push("reader");
    return bootReader();
  },
  bootSyncEngineWriter: () => {
    bootOrder.push("writer");
    return bootWriter();
  },
}));
vi.mock("../db/sqlite.js", () => ({
  switchSqliteUser: (userId: string | null) => {
    bootOrder.push(`switch:${String(userId)}`);
    return switchSqliteUser();
  },
  getSqliteDb: async () => ({ migrationClient: () => "client" }),
}));
const migrateSchemas = vi.hoisted(() => vi.fn());
vi.mock("./anonymousPartitionPreflight.js", () => ({
  migrateModuleSchemas: (client: unknown) => {
    bootOrder.push("schemas");
    return migrateSchemas(client);
  },
}));
const refreshCaches = vi.hoisted(() => vi.fn());
vi.mock("../syncEngine/refreshCachesAfterPull.js", () => ({
  refreshCachesAfterPull: (...args: unknown[]) => {
    bootOrder.push("caches");
    return refreshCaches(...args);
  },
}));
vi.mock("../syncEngine/applyPullOp.js", () => ({
  CLIENT_PULL_SUPPORTED_TABLES: ["finyk_manual_expenses", "nutrition_meals"],
}));
const trackHandoff = vi.hoisted(() => vi.fn());
vi.mock("./anonymousLeftoversOnLogout", () => ({
  trackAnonymousHandoff: (userId: string, run: Promise<unknown>) => {
    trackHandoff(userId, run);
    run.catch(() => undefined);
  },
}));

import {
  __resetAnonGateSyncForTests,
  bootSyncForUser,
  openProfilePartition,
  runFastPath,
} from "./anonGateSync";

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

describe("anonGateSync", () => {
  beforeEach(() => {
    bootReader.mockClear();
    bootWriter.mockClear();
    switchSqliteUser.mockReset();
    switchSqliteUser.mockResolvedValue(undefined);
    repairOutbox.mockReset();
    repairOutbox.mockResolvedValue(undefined);
    trackHandoff.mockClear();
    bootOrder.length = 0;
    performance.clearMarks();
    __resetAnonGateSyncForTests();
  });

  describe("openProfilePartition", () => {
    beforeEach(() => {
      migrateSchemas.mockReset();
      refreshCaches.mockReset();
    });

    it("перемикає партицію, доганяє схеми й перечитує кеші модулів", async () => {
      await openProfilePartition("user-1");
      expect(bootOrder).toEqual(["switch:user-1", "schemas", "caches"]);
      expect(refreshCaches).toHaveBeenCalledWith(
        "client",
        "user-1",
        new Set(["finyk_manual_expenses", "nutrition_meals"]),
      );
    });

    it("збій перемикання не ковтається, збій кешів ковтається", async () => {
      refreshCaches.mockRejectedValueOnce(new Error("read"));
      await expect(openProfilePartition("user-1")).resolves.toBeUndefined();
      switchSqliteUser.mockRejectedValueOnce(new Error("no storage"));
      await expect(openProfilePartition("user-1")).rejects.toThrow(
        "no storage",
      );
    });
  });

  describe("bootSyncForUser", () => {
    it("switches the partition to the user BEFORE booting reader and writer", async () => {
      await bootSyncForUser("user-1");
      expect(bootOrder[0]).toBe("switch:user-1");
      expect(bootOrder).toContain("reader");
      expect(bootOrder).toContain("writer");
      expect(bootOrder.indexOf("switch:user-1")).toBeLessThan(
        bootOrder.indexOf("reader"),
      );
      expect(bootOrder.indexOf("switch:user-1")).toBeLessThan(
        bootOrder.indexOf("writer"),
      );
    });

    it("does not switch a second time with switchPartition:false", async () => {
      await bootSyncForUser("user-1", { switchPartition: false });
      expect(switchSqliteUser).not.toHaveBeenCalled();
      expect(bootReader).toHaveBeenCalledTimes(1);
      expect(bootWriter).toHaveBeenCalledTimes(1);
    });

    it("swallows a partition switch failure", async () => {
      switchSqliteUser.mockRejectedValueOnce(new Error("opfs"));
      await expect(bootSyncForUser("user-1")).resolves.toBeUndefined();
    });
  });

  describe("runFastPath", () => {
    it("switches once, repairs the outbox BEFORE booting reader/writer, one boot under repeated calls", async () => {
      // Повторний виклик: StrictMode запускає ефект двічі підряд.
      const first = runFastPath("user-1");
      const second = runFastPath("user-1");
      expect(second).toBe(first);
      await first;
      await flush();
      expect(repairOutbox).toHaveBeenCalledTimes(1);
      expect(repairOutbox).toHaveBeenCalledWith("user-1");
      expect(bootReader).toHaveBeenCalledTimes(1);
      expect(bootWriter).toHaveBeenCalledTimes(1);
      expect(switchSqliteUser).toHaveBeenCalledTimes(1);
      expect(bootOrder).toEqual([
        "switch:user-1",
        "repair",
        "reader",
        "writer",
      ]);
      expect(bootOrder).not.toContain("switch:null");
    });

    it("marks probe-skipped after the switch and tracks the handoff with the switch promise", async () => {
      let release!: () => void;
      switchSqliteUser.mockImplementation(
        () => new Promise<void>((done) => (release = done)),
      );
      const run = runFastPath("user-1");
      expect(trackHandoff).toHaveBeenCalledTimes(1);
      expect(trackHandoff.mock.calls[0]?.[0]).toBe("user-1");
      expect(
        performance.getEntriesByName("anon-gate:probe-skipped"),
      ).toHaveLength(0);
      await vi.waitFor(() => expect(switchSqliteUser).toHaveBeenCalled());
      release();
      await run;
      expect(
        performance.getEntriesByName("anon-gate:probe-skipped"),
      ).toHaveLength(1);
      await flush();
    });

    it("keeps booting sync when the background outbox repair fails", async () => {
      repairOutbox.mockRejectedValueOnce(new Error("boom"));
      await runFastPath("user-1");
      await flush();
      expect(repairOutbox).toHaveBeenCalledTimes(1);
      expect(bootReader).toHaveBeenCalledTimes(1);
      expect(bootWriter).toHaveBeenCalledTimes(1);
    });

    it("rejects without probe-skipped, repair or boot when the partition switch fails", async () => {
      switchSqliteUser.mockRejectedValueOnce(new Error("opfs"));
      await expect(runFastPath("user-1")).rejects.toThrow("opfs");
      await flush();
      expect(
        performance.getEntriesByName("anon-gate:probe-skipped"),
      ).toHaveLength(0);
      expect(repairOutbox).not.toHaveBeenCalled();
      expect(bootReader).not.toHaveBeenCalled();
      expect(bootWriter).not.toHaveBeenCalled();
    });

    it("allows a new run after a failed one (single-flight is released)", async () => {
      switchSqliteUser.mockRejectedValueOnce(new Error("opfs"));
      await expect(runFastPath("user-1")).rejects.toThrow("opfs");
      await flush();
      await expect(runFastPath("user-1")).resolves.toBeUndefined();
      await flush();
      expect(bootWriter).toHaveBeenCalledTimes(1);
    });
  });
});
