// Status: Active
import { MMKV } from "react-native-mmkv";
import { createSqliteKVStore } from "@sergeant/shared";

import { getActiveSqliteKvStore } from "../../core/db/kvStoreBoot";
import {
  _getMMKVInstance,
  _setMMKVInstance,
  createModuleStorage,
  mobileKVStore,
} from "../storage";

jest.mock("../../core/db/kvStoreBoot", () => ({
  getActiveSqliteKvStore: jest.fn(),
}));

const mmkv = new MMKV({ id: "storage-durability-tests" });
const originalMmkv = _getMMKVInstance();
const sqliteStore = jest.mocked(getActiveSqliteKvStore);

function activateSqlite() {
  const disk = new Map([["ledger", "sqlite snapshot"]]);
  sqliteStore.mockReturnValue(
    createSqliteKVStore({
      boot: { loaded: true, warmCache: new Map(disk) },
      sqlite: {
        upsert({ key, value }) {
          disk.set(key, value);
        },
        remove(key) {
          disk.delete(key);
        },
      },
    }),
  );
  return disk;
}

beforeEach(() => {
  mmkv.clearAll();
  _setMMKVInstance(mmkv);
  sqliteStore.mockReturnValue(null);
});

afterEach(() => {
  _setMMKVInstance(originalMmkv);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it("читає MMKV до готовності SQLite й після перемикання пише в обидва сховища", () => {
  mobileKVStore.setString("ledger", "previous mirror value");
  expect(mobileKVStore.getString("ledger")).toBe("previous mirror value");

  const disk = activateSqlite();
  mmkv.set("mirror-only", "stale");
  expect(mobileKVStore.getString("ledger")).toBe("sqlite snapshot");
  expect(mobileKVStore.getString("mirror-only")).toBeNull();
  expect(mobileKVStore.listKeys()).toEqual(["ledger"]);

  const onChange = jest.fn();
  const unsubscribe = mobileKVStore.onChange("ledger", onChange);
  mobileKVStore.setString("ledger", "new entry");
  expect(disk.get("ledger")).toBe("new entry");
  expect(mmkv.getString("ledger")).toBe("new entry");

  mobileKVStore.remove("ledger");
  expect(disk.has("ledger")).toBe(false);
  expect(mmkv.getString("ledger")).toBeUndefined();
  expect(onChange.mock.calls).toEqual([["new entry"], [null]]);
  unsubscribe();
  mobileKVStore.setString("ledger", "after unsubscribe");
  expect(onChange).toHaveBeenCalledTimes(2);
});

it("записує й видаляє в SQLite попри помилки дзеркала MMKV", () => {
  const disk = activateSqlite();
  const mirrorWrite = jest.spyOn(mmkv, "set").mockImplementation(() => {
    throw new Error("MMKV write failed");
  });
  const mirrorRemove = jest.spyOn(mmkv, "delete").mockImplementation(() => {
    throw new Error("MMKV remove failed");
  });

  mobileKVStore.setString("ledger", "persisted");
  expect(disk.get("ledger")).toBe("persisted");
  expect(mobileKVStore.getString("ledger")).toBe("persisted");
  expect(mirrorWrite).toHaveBeenCalledWith("ledger", "persisted");

  mobileKVStore.remove("ledger");
  expect(disk.has("ledger")).toBe(false);
  expect(mobileKVStore.getString("ledger")).toBeNull();
  expect(mirrorRemove).toHaveBeenCalledWith("ledger");
});

it("записує останню відкладену зміну, пропускає дубль і скасовує запис при видаленні", () => {
  jest.useFakeTimers();
  const store = createModuleStorage({ defaultDebounceMs: 100 });
  const write = jest.spyOn(mmkv, "set");

  store.writeJSONDebounced("draft", { amount: 100 });
  jest.advanceTimersByTime(75);
  store.writeJSONDebounced("draft", { amount: 200 });
  jest.advanceTimersByTime(99);
  expect(store.readJSON("draft")).toBeNull();
  jest.advanceTimersByTime(1);
  expect(store.readJSON("draft")).toEqual({ amount: 200 });

  store.writeJSONDebounced("draft", { amount: 200 });
  jest.advanceTimersByTime(100);
  expect(write).toHaveBeenCalledTimes(1);

  store.writeJSONDebounced("draft", { amount: 300 });
  expect(store.removeItem("draft")).toBe(true);
  jest.advanceTimersByTime(100);
  expect(store.readJSON("draft")).toBeNull();
  expect(write).toHaveBeenCalledTimes(1);
});

it("скидає всі відкладені записи одразу й прибирає їхні таймери", () => {
  jest.useFakeTimers();
  const store = createModuleStorage({ defaultDebounceMs: 100 });
  const write = jest.spyOn(mmkv, "set");

  store.writeJSONDebounced("draft", { amount: 0 });
  store.writeJSONDebounced("filter", false, 200);
  store.flushPendingWrites();

  expect(store.readJSON("draft")).toEqual({ amount: 0 });
  expect(store.readJSON("filter")).toBe(false);
  jest.runAllTimers();
  expect(write).toHaveBeenCalledTimes(2);
});
