import { describe, expect, it, vi } from "vitest";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { ensureModuleSchemas } from "./moduleSchemas";
import { getTableColumns } from "./pullSchemaCache";

const makeClient = (): SqliteMigrationClient =>
  ({ exec: vi.fn(), run: vi.fn(), all: vi.fn() }) as never;

describe("ensureModuleSchemas", () => {
  it("мігрує партицію один раз, скільки б тіків не прийшло", async () => {
    const client = makeClient();
    const migrate = vi.fn(async () => undefined);
    await Promise.all([
      ensureModuleSchemas(client, migrate),
      ensureModuleSchemas(client, migrate),
    ]);
    await ensureModuleSchemas(client, migrate);
    expect(migrate).toHaveBeenCalledTimes(1);
  });

  it("нова партиція (інший клієнт) мігрується окремо", async () => {
    const migrate = vi.fn(async () => undefined);
    await ensureModuleSchemas(makeClient(), migrate);
    await ensureModuleSchemas(makeClient(), migrate);
    expect(migrate).toHaveBeenCalledTimes(2);
  });

  it("збій не запамʼятовується: наступний тік пробує знову", async () => {
    const client = makeClient();
    const migrate = vi
      .fn<(c: SqliteMigrationClient) => Promise<void>>()
      .mockRejectedValueOnce(new Error("SQLITE_BUSY"))
      .mockResolvedValueOnce(undefined);
    await expect(ensureModuleSchemas(client, migrate)).rejects.toThrow(
      "SQLITE_BUSY",
    );
    await expect(ensureModuleSchemas(client, migrate)).resolves.toBeUndefined();
    expect(migrate).toHaveBeenCalledTimes(2);
  });

  it("пізня відповідь PRAGMA не замінює актуальну схему після міграції", async () => {
    let resolveOld!: (rows: { name: string }[]) => void;
    const beforeMigration = new Promise<{ name: string }[]>((resolve) => {
      resolveOld = resolve;
    });
    const client = makeClient();
    vi.mocked(client.all)
      .mockReturnValueOnce(beforeMigration)
      .mockResolvedValue([{ name: "id" }, { name: "deleted_at" }]);
    const oldRead = getTableColumns(client, "test_table");
    await ensureModuleSchemas(client, async () => undefined);
    expect(await getTableColumns(client, "test_table")).toEqual([
      "id",
      "deleted_at",
    ]);

    resolveOld([{ name: "id" }]);
    expect(await oldRead).toEqual(["id"]);
    expect(await getTableColumns(client, "test_table")).toEqual([
      "id",
      "deleted_at",
    ]);
    expect(client.all).toHaveBeenCalledTimes(2);
  });

  it("після часткового збою не повертає стару схему з кешу", async () => {
    const client = makeClient();
    vi.mocked(client.all)
      .mockResolvedValueOnce([{ name: "id" }])
      .mockResolvedValueOnce([{ name: "id" }, { name: "deleted_at" }]);
    expect(await getTableColumns(client, "test_table")).toEqual(["id"]);
    await expect(
      ensureModuleSchemas(client, async () => {
        throw new Error("SQLITE_BUSY");
      }),
    ).rejects.toThrow("SQLITE_BUSY");

    expect(await getTableColumns(client, "test_table")).toEqual([
      "id",
      "deleted_at",
    ]);
  });
});
