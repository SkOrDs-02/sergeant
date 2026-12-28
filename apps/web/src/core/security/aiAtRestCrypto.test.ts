import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";

import { logger } from "@shared/lib";
import { ensureKey, resetKey } from "./aiAtRestCrypto";

function readStoredKey(): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("sergeant_ai_at_rest", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("keys");
    req.onsuccess = () => {
      const db = req.result;
      const get = db.transaction("keys").objectStore("keys").get("v1");
      get.onsuccess = () => {
        db.close();
        resolve(get.result);
      };
      get.onerror = () => reject(get.error);
    };
    req.onerror = () => reject(req.error);
  });
}

describe("aiAtRestCrypto.ensureKey (#1)", () => {
  beforeEach(() => {
    (globalThis as { indexedDB?: IDBFactory }).indexedDB = new IDBFactory();
    resetKey();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ключ, який повернуто, вже лежить в IndexedDB", async () => {
    const key = await ensureKey();
    expect(key).not.toBeNull();
    expect(await readStoredKey()).toBeDefined();
  });

  it("перервана транзакція: ключ не віддається (без ключа лише в памʼяті)", async () => {
    const proto = Object.getPrototypeOf(
      (
        await new Promise<IDBDatabase>((resolve) => {
          const req = indexedDB.open("probe", 1);
          req.onupgradeneeded = () => req.result.createObjectStore("s");
          req.onsuccess = () => resolve(req.result);
        })
      )
        .transaction("s", "readwrite")
        .objectStore("s"),
    ) as IDBObjectStore;
    vi.spyOn(proto, "put").mockImplementation(function (this: IDBObjectStore) {
      this.transaction.abort();
      return {} as IDBRequest<IDBValidKey>;
    });
    expect(await ensureKey()).toBeNull();
  });

  // SERGEANT-WEB-1X: Safari на iPhone може синхронно відмовити в клонуванні
  // CryptoKey. fake-indexeddb ковтає винятки з колбеків, тож доказ, що виняток
  // спіймано нами: у лог доходить сам DataCloneError, а не AbortError.
  it("put кидає DataCloneError: помилку спіймано, наступна спроба дає ключ", async () => {
    const cloneError = new DOMException(
      "The object can not be cloned.",
      "DataCloneError",
    );
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => {
      throw cloneError;
    });
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    expect(await ensureKey()).toBeNull();
    expect(warn).toHaveBeenCalledWith("[aiAtRest] key unavailable", cloneError);
    expect(await readStoredKey()).toBeUndefined();

    expect(await ensureKey()).not.toBeNull();
    expect(await readStoredKey()).toBeDefined();
  });
});
