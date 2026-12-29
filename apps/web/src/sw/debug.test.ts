// Status: Active

import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cacheEntryCount } from "./cache";
import { buildSwSnapshot, setDebugEnabled } from "./debug";
import {
  __resetNotifiedKeysForTests,
  loadNotifiedKeys,
  notifiedKeys,
} from "./notifiedKeys";
import { CACHE_NAMES, SW_VERSION } from "./version";

vi.mock("./cache", () => ({ cacheEntryCount: vi.fn() }));
vi.mock("./notifiedKeys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./notifiedKeys")>();
  return { ...actual, loadNotifiedKeys: vi.fn(actual.loadNotifiedKeys) };
});

function stubCacheNames(names: string[]) {
  const keys = vi.fn(async () => names);
  vi.stubGlobal("caches", { keys });
  return keys;
}

async function seedNotificationKeys(keys: string[]): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("sergeant-sw", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("notified-keys");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("notified-keys", "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      for (const key of keys)
        transaction.objectStore("notified-keys").put(1, key);
    });
  } finally {
    db.close();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(cacheEntryCount).mockResolvedValue(null);
  __resetNotifiedKeysForTests();
  setDebugEnabled(false);
  vi.stubGlobal("indexedDB", new IDBFactory());
});

afterEach(() => {
  __resetNotifiedKeysForTests();
  setDebugEnabled(false);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("buildSwSnapshot", () => {
  it("показує всі назви, рахує до пʼяти кешів Workbox і читає ключі з IndexedDB", async () => {
    const names = [
      "workbox-first",
      CACHE_NAMES.navigations,
      "workbox-second",
      "foreign-cache",
      "workbox-third",
      "workbox-fourth",
      CACHE_NAMES.api,
      "workbox-fifth",
      "workbox-sixth",
    ];
    stubCacheNames(names);
    const counts = {
      [CACHE_NAMES.navigations]: 0,
      [CACHE_NAMES.api]: 2,
      "workbox-first": 12,
      "workbox-second": null,
      "workbox-third": 3,
      "workbox-fourth": 4,
      "workbox-fifth": 5,
    };
    const cacheCounts = new Map(Object.entries(counts));
    vi.mocked(cacheEntryCount).mockImplementation(
      async (name) => cacheCounts.get(name) ?? null,
    );
    await seedNotificationKeys([
      "routine_notify_h1_08:00_2026-06-14",
      "routine_notify_h2_10:00_2026-06-14",
    ]);
    expect(notifiedKeys.size).toBe(0);

    await expect(buildSwSnapshot()).resolves.toEqual({
      ok: true,
      version: SW_VERSION,
      debugEnabled: false,
      caches: { names, counts },
      reminders: { notifiedKeys: 2 },
    });
    expect(cacheEntryCount).toHaveBeenCalledTimes(7);
    expect(cacheEntryCount).not.toHaveBeenCalledWith("workbox-sixth");
    expect(cacheEntryCount).not.toHaveBeenCalledWith("foreign-cache");
  });

  it("повертає null для кількості нагадувань, якщо гідратація відхилена", async () => {
    stubCacheNames([]);
    vi.mocked(cacheEntryCount).mockResolvedValue(0);
    vi.mocked(loadNotifiedKeys).mockRejectedValueOnce(
      new Error("load failure"),
    );

    await expect(buildSwSnapshot()).resolves.toMatchObject({
      ok: true,
      caches: {
        counts: { [CACHE_NAMES.navigations]: 0, [CACHE_NAMES.api]: 0 },
      },
      reminders: { notifiedKeys: null },
    });
  });

  it("повертає помилку викликачеві, якщо перелік кешів недоступний", async () => {
    const error = new Error("cache names unavailable");
    stubCacheNames([]).mockRejectedValueOnce(error);

    await expect(buildSwSnapshot()).rejects.toBe(error);
    expect(cacheEntryCount).not.toHaveBeenCalled();
  });
});

describe("setDebugEnabled", () => {
  it.each([true, false])(
    "оновлює прапорець діагностики й логує лише в DEV=%s",
    async (isDev) => {
      stubCacheNames([]);
      vi.stubEnv("DEV", isDev);
      const log = vi.spyOn(console, "log").mockImplementation(() => {});

      setDebugEnabled(true);
      await expect(buildSwSnapshot()).resolves.toMatchObject({
        ok: true,
        debugEnabled: true,
      });

      setDebugEnabled(false);
      await expect(buildSwSnapshot()).resolves.toMatchObject({
        debugEnabled: false,
      });
      expect(log).toHaveBeenCalledTimes(isDev ? 1 : 0);
    },
  );
});
