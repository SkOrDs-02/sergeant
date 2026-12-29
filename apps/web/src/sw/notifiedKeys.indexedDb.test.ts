// Status: Active

import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetNotifiedKeysForTests,
  loadNotifiedKeys,
  notifiedKeys,
  recordNotified,
} from "./notifiedKeys";

function resultOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withNotifiedStore<T>(
  mode: IDBTransactionMode,
  operate: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await resultOf(indexedDB.open("sergeant-sw", 1));
  try {
    const transaction = db.transaction("notified-keys", mode);
    const committed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const result = resultOf(operate(transaction.objectStore("notified-keys")));
    const [value] = await Promise.all([result, committed]);
    return value;
  } finally {
    db.close();
  }
}

function storedKeys() {
  return withNotifiedStore("readonly", (store) => store.getAllKeys());
}

describe("notifiedKeys у сховищі IndexedDB", () => {
  beforeEach(async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    __resetNotifiedKeysForTests();
    // Створення сховища проходить тим самим шляхом, що й запуск воркера.
    await loadNotifiedKeys();
  });

  afterEach(() => {
    __resetNotifiedKeysForTests();
    vi.unstubAllGlobals();
  });

  it("відновлює збережений ключ лише один раз після скидання памʼяті воркера", async () => {
    const key = "routine_notify_h1_08:00_2026-06-14";
    recordNotified(key);
    recordNotified(key);
    await vi.waitFor(async () => expect(await storedKeys()).toEqual([key]));
    await withNotifiedStore("readwrite", (store) => store.put(1, 42));

    __resetNotifiedKeysForTests();
    const hydration = loadNotifiedKeys();
    expect(loadNotifiedKeys()).toBe(hydration);
    await hydration;

    expect([...notifiedKeys]).toEqual([key]);
  });

  it("після запису за новий день видаляє старий ключ із памʼяті та сховища", async () => {
    const stale = "routine_notify_h1_08:00_2026-06-14";
    const existingToday = "routine_notify_h2_09:00_2026-06-15";
    const newToday = "routine_notify_h3_10:00_2026-06-15";
    await withNotifiedStore("readwrite", (store) => store.put(1, stale));
    await withNotifiedStore("readwrite", (store) =>
      store.put(1, existingToday),
    );

    __resetNotifiedKeysForTests();
    await loadNotifiedKeys();
    expect([...notifiedKeys]).toEqual([stale, existingToday]);

    recordNotified(newToday);
    expect([...notifiedKeys]).toEqual([existingToday, newToday]);
    await vi.waitFor(async () =>
      expect(await storedKeys()).toEqual([existingToday, newToday]),
    );

    __resetNotifiedKeysForTests();
    await loadNotifiedKeys();
    expect([...notifiedKeys]).toEqual([existingToday, newToday]);
  });
});
