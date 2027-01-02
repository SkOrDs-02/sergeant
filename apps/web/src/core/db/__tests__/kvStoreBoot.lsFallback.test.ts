// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { kvStore } from "@sergeant/db-schema/sqlite";

import { __resetKvStoreBootForTests, bootstrapKvStore } from "../kvStoreBoot";
import { KV_LS_FALLBACK_JOURNAL_KEY } from "../kvLsFallbackJournal";
import { __resetSqliteDbForTests, getSqliteDb } from "../sqlite";
import type { SqliteDbHandle } from "../sqlite";
import { webKVStore } from "@shared/lib/storage/storage";
import { createModuleStorage } from "@shared/lib/storage/createModuleStorage";
import {
  inProcessWorkers,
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

function denyLocalStorage() {
  return vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Storage access denied", "SecurityError");
  });
}

describe("bootstrapKvStore: записи сесії на LS-фолбеку", () => {
  it("запускає SQLite, коли читання localStorage кидає SecurityError", async () => {
    const storage = denyLocalStorage();
    try {
      await expect(okBoot()).resolves.toMatchObject({ loaded: true });
      webKVStore.setString("available-in-sqlite", "kept");
      await vi.waitFor(async () =>
        expect(await diskRows()).toMatchObject({
          "available-in-sqlite": "kept",
        }),
      );
    } finally {
      storage.mockRestore();
    }
  });

  it("дозволяє записувати й видаляти в памʼяті, коли SQLite і localStorage недоступні", async () => {
    await bootstrapKvStore({
      getDb: () => Promise.reject(new Error("SQLite unavailable")),
      broadcastChannel: null,
      onError: () => {},
    });
    const storage = denyLocalStorage();
    try {
      webKVStore.setString("available-in-memory", "session-value");
      expect(webKVStore.getString("available-in-memory")).toBe("session-value");
      webKVStore.remove("available-in-memory");
      expect(webKVStore.getString("available-in-memory")).toBeNull();
    } finally {
      storage.mockRestore();
    }
  });

  it("переносить оновлені й нові ключі, записані під час повторного буту", async () => {
    await bootstrapKvStore({
      getDb: () => Promise.reject(new Error("SQLite unavailable")),
      broadcastChannel: null,
      onError: () => {},
    });
    webKVStore.setString("draft", "fallback-first");
    const worker = inProcessWorkers.at(-1);
    if (!worker) throw new Error("Missing SQLite worker");
    const forward = worker.postMessage.bind(worker);
    let release: (() => void) | undefined;
    vi.spyOn(worker, "postMessage").mockImplementation((message) => {
      if (message.kind === "run" && message.bind.includes("fallback-first")) {
        release = () => forward(message);
        return;
      }
      forward(message);
    });

    const recovered = okBoot();
    try {
      await vi.waitFor(() => expect(release).toBeDefined());
      webKVStore.setString("draft", "fallback-newer");
      webKVStore.setString("late", "fallback-added");
    } finally {
      release?.();
    }

    await recovered;
    expect(await diskRows()).toMatchObject({
      draft: "fallback-newer",
      late: "fallback-added",
    });
    expect(localStorage.getItem("draft")).toBeNull();
    expect(localStorage.getItem("late")).toBeNull();
  });

  it.each([
    { action: "retry", expected: "fallback-kept" },
    { action: "edit", expected: "newer-sqlite" },
    { action: "remove", expected: undefined },
    { action: "edit-with-later-fallback", expected: "fallback-later" },
  ])(
    "після збою перенесення зберігає останню дію ($action)",
    async ({ action, expected }) => {
      await okBoot();
      webKVStore.setString("draft", "older");
      await vi.waitFor(async () =>
        expect((await diskRows())["draft"]).toBe("older"),
      );
      await fallbackSession(() => {
        webKVStore.setString("draft", "fallback-kept");
        webKVStore.setString("other-draft", "still-in-journal");
      });
      const worker = inProcessWorkers.at(-1);
      if (!worker) throw new Error("Missing SQLite worker");
      const forward = worker.postMessage.bind(worker);
      const failure = new Error("SQLite write failed");
      let failed = false;
      vi.spyOn(worker, "postMessage").mockImplementation((message) => {
        if (
          !failed &&
          message.kind === "run" &&
          message.bind.includes("fallback-kept")
        ) {
          failed = true;
          throw failure;
        }
        if (
          action === "edit-with-later-fallback" &&
          message.kind === "run" &&
          message.bind.includes("newer-sqlite")
        ) {
          localStorage.setItem("draft", "fallback-later");
        }
        forward(message);
      });
      const onError = vi.fn();

      await bootstrapKvStore({
        getDb: async () => disk,
        broadcastChannel: null,
        onError,
      });

      expect(onError).toHaveBeenCalledWith(
        "kv-store-ls-fallback",
        expect.objectContaining({ cause: failure }),
      );
      expect(webKVStore.getString("draft")).toBe("fallback-kept");
      expect(localStorage.getItem("draft")).toBe("fallback-kept");
      expect(localStorage.getItem(KV_LS_FALLBACK_JOURNAL_KEY)).toBe(
        '["draft","other-draft"]',
      );

      if (action === "edit" || action === "edit-with-later-fallback") {
        webKVStore.setString("draft", "newer-sqlite");
      }
      if (action === "remove") webKVStore.remove("draft");
      if (action !== "retry") {
        await vi.waitFor(async () => {
          expect((await diskRows())["draft"]).toBe(
            action === "remove" ? undefined : "newer-sqlite",
          );
          expect(localStorage.getItem(KV_LS_FALLBACK_JOURNAL_KEY)).toBe(
            action === "edit-with-later-fallback"
              ? '["draft","other-draft"]'
              : '["other-draft"]',
          );
        });
      }
      __resetKvStoreBootForTests();
      await okBoot();
      const final = await diskRows();
      expect(final["draft"]).toBe(expected);
      expect(final["other-draft"]).toBe("still-in-journal");
      expect(localStorage.getItem(KV_LS_FALLBACK_JOURNAL_KEY)).toBeNull();
    },
  );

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

  it("переносить новіший JSON модуля з резервного журналу до SQLite", async () => {
    const storage = createModuleStorage();
    const key = "module-pantry-units";
    await okBoot();
    expect(storage.writeJSON(key, { cocoa: "шт" })).toBe(true);
    await vi.waitFor(async () =>
      expect((await diskRows())[key]).toBe('{"cocoa":"шт"}'),
    );

    await fallbackSession(() => {
      expect(storage.writeJSON(key, { cocoa: "г" })).toBe(true);
      expect(localStorage.getItem(KV_LS_FALLBACK_JOURNAL_KEY)).toBe(
        JSON.stringify([key]),
      );
    });

    await okBoot();
    expect(storage.readJSON(key)).toEqual({ cocoa: "г" });
    expect((await diskRows())[key]).toBe('{"cocoa":"г"}');
    expect(localStorage.getItem(key)).toBeNull();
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
