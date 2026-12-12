/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";

const rekey = vi.fn(async (_client: unknown, _userId: string) => 0);
vi.mock("./anonymousDataMigration.js", () => ({
  rekeyStuckOutboxRows: (client: unknown, userId: string) =>
    rekey(client, userId),
}));

const sqlite = vi.hoisted(() => ({
  active: "user-1" as string | null,
  getSqliteDb: vi.fn(),
}));
vi.mock("../db/sqlite.js", () => ({
  readActiveSqliteUserId: () => sqlite.active,
  getSqliteDb: () => sqlite.getSqliteDb(),
}));

import { repairStuckOutboxForUser } from "./anonymousOutboxRepair";

beforeEach(() => {
  rekey.mockClear();
  sqlite.active = "user-1";
  sqlite.getSqliteDb.mockReset();
  sqlite.getSqliteDb.mockResolvedValue({ migrationClient: () => ({}) });
});

describe("repairStuckOutboxForUser", () => {
  it("rekeys in the user partition", async () => {
    await repairStuckOutboxForUser("user-1");
    expect(rekey).toHaveBeenCalledWith({}, "user-1");
  });

  it("does nothing when the active partition is not the user's", async () => {
    sqlite.active = null;
    await repairStuckOutboxForUser("user-1");
    expect(rekey).not.toHaveBeenCalled();
  });

  it("does nothing when the partition switched while the handle was opening", async () => {
    sqlite.getSqliteDb.mockImplementation(async () => {
      sqlite.active = null;
      return { migrationClient: () => ({}) };
    });
    await repairStuckOutboxForUser("user-1");
    expect(rekey).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    sqlite.getSqliteDb.mockRejectedValue(new Error("boom"));
    await expect(repairStuckOutboxForUser("user-1")).resolves.toBeUndefined();
  });
});
