/** Status: Active. Контракти локального сховища мобільного застосунку. */
import { act, renderHook } from "@testing-library/react-native";
import { MMKV } from "react-native-mmkv";

import { getActiveSqliteKvStore } from "../../core/db/kvStoreBoot";
import {
  _getMMKVInstance,
  _setMMKVInstance,
  createModuleStorage,
  mobileKVStore,
  safeReadLS,
  safeReadStringLS,
  safeRemoveLS,
  safeWriteLS,
  useLocalStorage,
} from "../storage";

jest.mock("../../core/db/kvStoreBoot", () => ({
  getActiveSqliteKvStore: jest.fn(),
}));

const originalStore = _getMMKVInstance();
const mmkv = new MMKV({ id: "mobile-storage-tests" });
const selectSqlite = jest.mocked(getActiveSqliteKvStore);
const unavailable = new Error("storage unavailable");

beforeEach(() => {
  mmkv.clearAll();
  _setMMKVInstance(mmkv);
  selectSqlite.mockReturnValue(null);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  _setMMKVInstance(originalStore);
});

describe("mobileKVStore", () => {
  it("switches from MMKV to SQLite reads and mirrors writes and removals", () => {
    mobileKVStore.setString("key", "from MMKV");
    mobileKVStore.setString("legacy", "MMKV only");
    expect(mobileKVStore.getString("key")).toBe("from MMKV");
    expect(mobileKVStore.listKeys()).toEqual(["key", "legacy"]);

    const unsubscribe = jest.fn();
    const onChange = jest.fn(() => unsubscribe);
    const values = new Map([["key", "from SQLite"]]);
    selectSqlite.mockReturnValue({
      getString: (key) => values.get(key) ?? null,
      setString: (key, value) => void values.set(key, value),
      remove: (key) => void values.delete(key),
      listKeys: () => [...values.keys()],
      onChange,
    });

    expect(mobileKVStore.getString("key")).toBe("from SQLite");
    expect(mobileKVStore.getString("legacy")).toBeNull();
    expect(mobileKVStore.listKeys()).toEqual(["key"]);
    const listener = jest.fn();
    mobileKVStore.onChange("key", listener)();
    expect(onChange).toHaveBeenCalledWith("key", listener);
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    mobileKVStore.setString("key", "updated");
    expect(values.get("key")).toBe("updated");
    expect(mmkv.getString("key")).toBe("updated");
    mobileKVStore.remove("key");
    expect(values.has("key")).toBe(false);
    expect(mmkv.getString("key")).toBeUndefined();
  });
});

describe("MMKV helpers", () => {
  it("keeps raw strings, parses JSON values, and falls back for missing or invalid data", () => {
    expect(safeWriteLS("raw", "01")).toBe(true);
    expect(safeReadStringLS("raw")).toBe("01");
    expect(safeReadLS("raw", "fallback")).toBe("fallback");
    expect(safeWriteLS("json", { value: false })).toBe(true);
    expect(safeReadLS("json")).toEqual({ value: false });
    expect(safeWriteLS("null", null)).toBe(true);
    expect(safeReadLS("null", false)).toBe(false);
    expect(safeRemoveLS("json")).toBe(true);
    expect(safeReadLS("json")).toBeNull();
    expect(safeReadStringLS("json", "missing")).toBe("missing");
  });

  it("returns fallbacks and failure flags when MMKV or serialization fails", () => {
    jest.spyOn(mmkv, "getString").mockImplementation(() => {
      throw unavailable;
    });
    jest.spyOn(mmkv, "set").mockImplementation(() => {
      throw unavailable;
    });
    jest.spyOn(mmkv, "delete").mockImplementation(() => {
      throw unavailable;
    });
    const circular = {
      toJSON() {
        throw unavailable;
      },
    };
    expect(safeReadLS("key", 3)).toBe(3);
    expect(safeReadStringLS("key")).toBeNull();
    expect(safeWriteLS("key", "value")).toBe(false);
    expect(safeWriteLS("key", circular)).toBe(false);
    expect(safeRemoveLS("key")).toBe(false);
  });
});

describe("useLocalStorage", () => {
  it.each(["compact", "0", "false", "", '"quoted"'])(
    "restores the exact same raw string %p after remounting",
    (value) => {
      const first = renderHook(() => useLocalStorage("pref", "fallback"));
      act(() => first.result.current[1](value));
      expect(mmkv.getString("pref")).toBe(value);
      first.unmount();
      const second = renderHook(() => useLocalStorage("pref", "fallback"));
      expect(second.result.current[0]).toBe(value);
    },
  );

  it("applies functional updates, listens only to the active key, and removes subscriptions", () => {
    const listeners = new Set<(key: string) => void>();
    jest
      .spyOn(mmkv, "addOnValueChangedListener")
      .mockImplementation((listener) => {
        listeners.add(listener);
        return { remove: () => void listeners.delete(listener) };
      });
    const set = mmkv.set.bind(mmkv);
    jest.spyOn(mmkv, "set").mockImplementation((key, value) => {
      set(key, value);
      for (const listener of listeners) listener(key);
    });

    const hook = renderHook(
      ({ key }: { key: string }) => useLocalStorage(key, { count: 0 }),
      { initialProps: { key: "counter" } },
    );
    const next = { count: 1 };
    act(() =>
      hook.result.current[1]((prev) => (prev.count === 0 ? next : prev)),
    );
    expect(hook.result.current[0]).toBe(next);
    act(() => mmkv.set("other", '{"count":2}'));
    expect(hook.result.current[0]).toBe(next);
    act(() => mmkv.set("counter", '{"count":3}'));
    expect(hook.result.current[0]).toEqual({ count: 3 });
    hook.rerender({ key: "other" });
    expect(hook.result.current[0]).toEqual({ count: 2 });
    expect(listeners.size).toBe(1);
    act(() => hook.result.current[2]());
    expect(mmkv.getString("other")).toBeUndefined();
    expect(hook.result.current[0]).toEqual({ count: 0 });
    hook.unmount();
    expect(listeners.size).toBe(0);
  });
});

describe("createModuleStorage", () => {
  it("uses the default delay for an invalid timing override", () => {
    jest.useFakeTimers();
    const storage = createModuleStorage();
    storage.writeJSONDebounced("key", null, Number.NaN);
    jest.advanceTimersByTime(499);
    expect(storage.readJSON("key", "missing")).toBe("missing");
    jest.advanceTimersByTime(1);
    expect(storage.readJSON("key", "missing")).toBeNull();
  });

  it("skips a pending key removed by a native listener during flush", () => {
    jest.useFakeTimers();
    const storage = createModuleStorage();
    storage.writeJSONDebounced("first", 1);
    storage.writeJSONDebounced("second", 2);
    const set = mmkv.set.bind(mmkv);
    jest.spyOn(mmkv, "set").mockImplementation((key, value) => {
      set(key, value);
      if (key === "first") storage.removeItem("second");
    });
    storage.flushPendingWrites();
    jest.runAllTimers();
    expect(storage.readJSON("first")).toBe(1);
    expect(storage.readRaw("second")).toBeNull();
  });

  it("keeps the last queued value per key, flushes on demand, and cancels removed keys", () => {
    jest.useFakeTimers();
    const storage = createModuleStorage({ defaultDebounceMs: 20 });
    const set = jest.spyOn(mmkv, "set");
    storage.writeJSONDebounced("a", 1);
    jest.advanceTimersByTime(10);
    storage.writeJSONDebounced("a", 2);
    storage.writeJSONDebounced("b", false, 100);
    storage.writeJSONDebounced("remove", 7);
    expect(storage.removeItem("remove")).toBe(true);
    jest.advanceTimersByTime(10);
    expect(storage.readJSON("a")).toBeNull();
    jest.advanceTimersByTime(10);
    expect(storage.readJSON("a")).toBe(2);
    expect(storage.readJSON("b")).toBeNull();
    storage.writeJSONDebounced("a", 2);
    storage.writeJSONDebounced("c", undefined);
    storage.flushPendingWrites();
    expect(storage.readJSON("b")).toBe(false);
    expect(storage.readRaw("c")).toBe("null");
    expect(storage.readRaw("remove", "missing")).toBe("missing");
    jest.runAllTimers();
    expect(set.mock.calls).toEqual([
      ["a", "2"],
      ["b", "false"],
      ["c", "null"],
    ]);
  });

  it("reports invalid JSON and failed native operations", () => {
    const storage = createModuleStorage({ name: "prefs" });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(storage.writeRaw("raw", null)).toBe(true);
    expect(storage.readRaw("raw")).toBe("");
    expect(storage.readJSON("raw", 3)).toBe(3);
    const circular = {
      toJSON() {
        throw unavailable;
      },
    };
    expect(storage.writeJSON("bad", circular)).toBe(false);
    storage.writeJSONDebounced("bad", circular);
    expect(storage.readRaw("bad")).toBeNull();

    jest.spyOn(mmkv, "set").mockImplementation(() => {
      throw unavailable;
    });
    jest.spyOn(mmkv, "delete").mockImplementation(() => {
      throw unavailable;
    });
    expect(storage.writeJSON("key", {})).toBe(false);
    expect(storage.writeRaw("key", "x")).toBe(false);
    expect(storage.removeItem("key")).toBe(false);
    expect(warn).toHaveBeenCalledTimes(6);
  });
});
