// Status: Active

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetActiveUserKeyForTests,
  getActiveUserKey,
} from "./activeUserKey";
import { cacheEntryCount, clearAppCaches, listStaleCaches } from "./cache";
import { ANON_PARTITION, SW_META_CACHE_NAME } from "./cachePolicy";
import { CACHE_NAMES } from "./version";

vi.mock("workbox-precaching", () => ({}));
vi.mock("workbox-routing", () => ({}));
vi.mock("workbox-strategies", () => ({}));
vi.mock("workbox-expiration", () => ({}));
vi.mock("workbox-cacheable-response", () => ({}));

const STORED_PARTITION = "0123456789abcdef0123456789abcdef";
const USER_CACHES = [
  CACHE_NAMES.navigations,
  CACHE_NAMES.api,
  SW_META_CACHE_NAME,
];
const PUBLIC_CACHES = [
  "workbox-precache-test",
  CACHE_NAMES.exerciseImages,
  "google-fonts-woff",
];
const FOREIGN_CACHE = "independent-app-cache";

function stubCacheStorage(initialNames: string[]) {
  const names = new Set(initialNames);
  const storage = {
    keys: vi.fn(async () => [...names]),
    has: vi.fn(async (name: string) => names.has(name)),
    open: vi.fn(async () => ({
      match: vi.fn(async () => new Response(STORED_PARTITION)),
      keys: vi.fn(async () => [new Request("https://example.test/")]),
    })),
    delete: vi.fn(async (name: string) => names.delete(name)),
  };
  vi.stubGlobal("caches", storage);
  return { names, storage };
}

beforeEach(() => {
  __resetActiveUserKeyForTests();
});

afterEach(() => {
  __resetActiveUserKeyForTests();
  vi.unstubAllGlobals();
});

describe("clearAppCaches", () => {
  it("за замовчуванням очищає кеші користувача й залишає публічні та сторонні", async () => {
    const { names, storage } = stubCacheStorage([
      ...USER_CACHES,
      ...PUBLIC_CACHES,
      FOREIGN_CACHE,
    ]);

    await expect(clearAppCaches()).resolves.toEqual({
      ok: true,
      deleted: USER_CACHES,
    });
    expect(storage.delete.mock.calls.map(([name]) => name)).toEqual(
      USER_CACHES,
    );
    expect([...names]).toEqual([...PUBLIC_CACHES, FOREIGN_CACHE]);
  });

  it("очищає кеші застосунку у режимі all, але залишає сторонній кеш", async () => {
    const allAppCaches = [...USER_CACHES, ...PUBLIC_CACHES];
    const { names } = stubCacheStorage([...allAppCaches, FOREIGN_CACHE]);

    await expect(clearAppCaches("all")).resolves.toEqual({
      ok: true,
      deleted: allAppCaches,
    });
    expect([...names]).toEqual([FOREIGN_CACHE]);
  });

  it("завершує всі спроби видалення й повертає помилку, якщо одна з них відхилена", async () => {
    const { names, storage } = stubCacheStorage(USER_CACHES);
    expect(await getActiveUserKey()).toBe(STORED_PARTITION);

    const failure = new DOMException(
      "CacheStorage is unavailable",
      "InvalidStateError",
    );
    const partitions: string[] = [];
    let finishLastDelete = () => {};
    const lastDelete = new Promise<void>((resolve) => {
      finishLastDelete = resolve;
    });
    storage.delete.mockImplementation(async (name) => {
      partitions.push(await getActiveUserKey());
      if (name === CACHE_NAMES.api) throw failure;
      if (name === SW_META_CACHE_NAME) await lastDelete;
      return names.delete(name);
    });

    let settled = false;
    const clearing = clearAppCaches()
      .finally(() => {
        settled = true;
      })
      .catch((error: unknown) => error);

    try {
      await vi.waitFor(() => {
        expect(storage.delete.mock.calls.map(([name]) => name)).toEqual(
          USER_CACHES,
        );
        expect(partitions).toEqual(USER_CACHES.map(() => ANON_PARTITION));
      });
      expect(settled).toBe(false);
    } finally {
      finishLastDelete();
    }

    const outcome = await clearing;
    expect([...names]).toEqual([CACHE_NAMES.api]);
    expect(outcome).toBeInstanceOf(Error);
    expect(outcome).toHaveProperty("cause", failure);
  });

  it("успішно завершується, якщо кеш уже зник, і не додає його до видалених", async () => {
    const { names, storage } = stubCacheStorage(USER_CACHES);
    storage.delete.mockImplementationOnce(async (name) => {
      names.delete(name);
      return false;
    });

    await expect(clearAppCaches()).resolves.toEqual({
      ok: true,
      deleted: [CACHE_NAMES.api, SW_META_CACHE_NAME],
    });
    expect([...names]).toEqual([]);
  });
});

describe("життєвий цикл кешу", () => {
  it("позначає старі покоління, залишаючи поточні, метадані та сторонні кеші", async () => {
    const stale = [
      "navigations-vretired",
      "api-cache-vretired",
      "exercise-images-vretired",
    ];
    stubCacheStorage([
      ...USER_CACHES,
      ...PUBLIC_CACHES,
      FOREIGN_CACHE,
      ...stale,
    ]);

    await expect(listStaleCaches()).resolves.toEqual(stale);
  });

  it("рахує записи в кеші та повертає null, якщо сховище недоступне", async () => {
    const { storage } = stubCacheStorage([]);
    await expect(cacheEntryCount(CACHE_NAMES.api)).resolves.toBe(1);
    expect(storage.open).toHaveBeenLastCalledWith(CACHE_NAMES.api);

    storage.open.mockRejectedValueOnce(new Error("unavailable"));
    await expect(cacheEntryCount(CACHE_NAMES.api)).resolves.toBeNull();
  });
});
