// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { kvStore } from "@sergeant/db-schema/sqlite";

import { __resetKvStoreBootForTests, bootstrapKvStore } from "../kvStoreBoot";
import { __resetSqliteDbForTests, getSqliteDb } from "../sqlite";
import type { SqliteDbHandle } from "../sqlite";
import { webKVStore } from "@shared/lib/storage/storage";
import {
  installInProcessSqliteWorker,
  uninstallInProcessSqliteWorker,
} from "./inProcessSqliteWorker";

/**
 * Знахідка 8: сесія на LS-фолбеку (SQLite не піднявся, напр. 404 чанка після
 * деплою) пише в localStorage. Наступний успішний бут мусить донести ці
 * записи в SQLite (фолбек новіший), а не підтягувати LS лише для відсутніх
 * ключів: інакше правка губиться, а видалений ключ воскресає.
 */
beforeEach(installInProcessSqliteWorker);
afterEach(uninstallInProcessSqliteWorker);

vi.stubGlobal("crossOriginIsolated", true);

let disk: SqliteDbHandle;

beforeEach(async () => {
  __resetSqliteDbForTests();
  __resetKvStoreBootForTests();
  localStorage.clear();
  Object.defineProperty(globalThis.navigator, "storage", {
    value: undefined,
    configurable: true,
  });
  Object.defineProperty(globalThis, "FileSystemFileHandle", {
    value: undefined,
    configurable: true,
  });
  // Справжня база в тестах `:memory:`; тут вона грає роль бази на диску.
  disk = { ...(await getSqliteDb()), vfs: "opfs-sahpool" };
});

afterEach(() => {
  __resetSqliteDbForTests();
  __resetKvStoreBootForTests();
  localStorage.clear();
  vi.restoreAllMocks();
});

const okBoot = () =>
  bootstrapKvStore({
    getDb: () => Promise.resolve(disk),
    broadcastChannel: null,
  });

async function fallbackSession(write: () => void): Promise<void> {
  __resetKvStoreBootForTests();
  const result = await bootstrapKvStore({
    getDb: () => Promise.reject(new Error("chunk 404")),
    broadcastChannel: null,
    onError: () => {},
  });
  expect(result.loaded).toBe(false);
  write();
  __resetKvStoreBootForTests();
}

async function diskRows(): Promise<Record<string, string>> {
  const rows = await disk.drizzle.select().from(kvStore);
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

describe("bootstrapKvStore: записи сесії на LS-фолбеку", () => {
  it("правка з фолбек-сесії перемагає старіше значення в SQLite", async () => {
    await okBoot();
    webKVStore.setString("theme", "light");
    await vi.waitFor(async () =>
      expect((await diskRows())["theme"]).toBe("light"),
    );

    await fallbackSession(() => webKVStore.setString("theme", "dark"));

    await okBoot();
    expect(webKVStore.getString("theme")).toBe("dark");
    expect((await diskRows())["theme"]).toBe("dark");
    expect(localStorage.getItem("theme")).toBeNull();
  });

  it("видалення у фолбек-сесії не воскрешає ключ із SQLite", async () => {
    await okBoot();
    webKVStore.setString("draft", "x");
    await vi.waitFor(async () => expect((await diskRows())["draft"]).toBe("x"));

    await fallbackSession(() => webKVStore.remove("draft"));

    await okBoot();
    expect(webKVStore.getString("draft")).toBeNull();
    expect((await diskRows())["draft"]).toBeUndefined();
  });

  it("ключ, записаний у фолбеку і потім видалений з SQLite, не повертається з LS", async () => {
    await fallbackSession(() => webKVStore.setString("banner", "dismissed"));

    await okBoot();
    expect(webKVStore.getString("banner")).toBe("dismissed");
    webKVStore.remove("banner");
    await vi.waitFor(async () =>
      expect((await diskRows())["banner"]).toBeUndefined(),
    );

    __resetKvStoreBootForTests();
    await okBoot();
    expect(webKVStore.getString("banner")).toBeNull();
  });

  it("не чіпає сторонні LS-ключі, яких фолбек-сесія не писала", async () => {
    localStorage.setItem("ph_foreign", "keep");
    await fallbackSession(() => webKVStore.setString("theme", "dark"));

    await okBoot();
    expect(localStorage.getItem("ph_foreign")).toBe("keep");
  });
});
