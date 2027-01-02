// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createModuleStorage } from "./createModuleStorage";

let storage: ReturnType<typeof createModuleStorage>;

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  storage = createModuleStorage({ name: "test" });
});
afterEach(() => {
  storage.flushPendingWrites();
  localStorage.clear();
  vi.useRealTimers();
});

describe("createModuleStorage: readJSON", () => {
  it("повертає fallback на відсутній ключ", () => {
    expect(storage.readJSON("x", { a: 1 })).toEqual({ a: 1 });
  });
  it("повертає fallback на битий JSON", () => {
    localStorage.setItem("bad", "{not json");
    expect(storage.readJSON("bad", [])).toEqual([]);
  });
  it("читає валідний JSON", () => {
    localStorage.setItem("ok", JSON.stringify({ n: 7 }));
    expect(storage.readJSON("ok")).toEqual({ n: 7 });
  });
});

describe("createModuleStorage: writeJSON round-trip", () => {
  it("серіалізує та десеріалізує значення", () => {
    expect(storage.writeJSON("k", { foo: "bar" })).toBe(true);
    expect(storage.readJSON("k")).toEqual({ foo: "bar" });
  });

  it("повертає false, коли localStorage відхиляє запис через квоту", () => {
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementationOnce(() => {
        throw new DOMException("Storage quota exceeded", "QuotaExceededError");
      });
    try {
      expect(storage.writeJSON("k", { foo: "bar" })).toBe(false);
      expect(storage.readJSON("k")).toBeNull();
    } finally {
      setItem.mockRestore();
    }
  });

  it("відхиляє завеликий JSON до звернення до сховища", () => {
    expect(storage.writeJSON("huge", "я".repeat(2_000_000))).toBe(false);
    expect(storage.readJSON("huge")).toBeNull();
  });

  it("лишає попередній JSON, коли нове значення має циклічне посилання", () => {
    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    expect(storage.writeJSON("k", { valid: true })).toBe(true);

    expect(storage.writeJSON("k", cycle)).toBe(false);
    storage.writeJSONDebounced("k", cycle);
    storage.flushPendingWrites();
    expect(storage.readJSON("k")).toEqual({ valid: true });
  });
});

describe("createModuleStorage: raw/remove", () => {
  it("readRaw/writeRaw без JSON", () => {
    storage.writeRaw("pref", "1");
    expect(storage.readRaw("pref")).toBe("1");
    expect(storage.readRaw("missing", "def")).toBe("def");
  });
  it("removeItem видаляє ключ", () => {
    storage.writeRaw("t", "hello");
    storage.removeItem("t");
    expect(storage.readRaw("t", null)).toBeNull();
  });
});

it("повертає резервні значення в середовищі без вебсховища", () => {
  const local = vi.spyOn(globalThis, "localStorage", "get");
  local.mockImplementation(
    () => undefined as unknown as typeof globalThis.localStorage,
  );
  try {
    expect(storage.readJSON("k", { fallback: true })).toEqual({
      fallback: true,
    });
    expect(storage.readRaw("k", "fallback")).toBe("fallback");
    expect(storage.writeJSON("k", {})).toBe(false);
    expect(storage.writeRaw("k", "value")).toBe(false);
    expect(storage.removeItem("k")).toBe(false);
    storage.writeJSONDebounced("k", {});
  } finally {
    local.mockRestore();
  }
  storage.flushPendingWrites();
  expect(storage.readJSON("k")).toBeNull();
});

describe("createModuleStorage: debounce + skip-if-equal", () => {
  it("затримує запис, пропускає ідентичне значення", () => {
    vi.useFakeTimers();
    storage.writeJSONDebounced("k", { a: 1 }, 200);
    expect(localStorage.getItem("k")).toBeNull();
    vi.advanceTimersByTime(201);
    expect(JSON.parse(localStorage.getItem("k")!)).toEqual({ a: 1 });

    const spy = vi.spyOn(Storage.prototype, "setItem");
    storage.writeJSONDebounced("k", { a: 1 }, 200);
    vi.advanceTimersByTime(500);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("останнє значення перемагає", () => {
    vi.useFakeTimers();
    storage.writeJSONDebounced("q", 1, 300);
    storage.writeJSONDebounced("q", 2, 300);
    storage.writeJSONDebounced("q", 3, 300);
    vi.advanceTimersByTime(301);
    expect(JSON.parse(localStorage.getItem("q")!)).toBe(3);
  });

  it("записує повторне значення, якщо поточне сховище вже не має ключа", () => {
    expect(storage.writeJSON("k", { a: 1 })).toBe(true);
    localStorage.removeItem("k");

    storage.writeJSONDebounced("k", { a: 1 });
    storage.flushPendingWrites();

    expect(storage.readJSON("k")).toEqual({ a: 1 });
  });

  it("flushPendingWrites одразу скидає буфер", () => {
    vi.useFakeTimers();
    storage.writeJSONDebounced("p", "v", 500);
    expect(localStorage.getItem("p")).toBeNull();
    storage.flushPendingWrites();
    expect(JSON.parse(localStorage.getItem("p")!)).toBe("v");
  });

  it("записує відкладене undefined як JSON null", () => {
    storage.writeJSONDebounced("p", undefined);
    storage.flushPendingWrites();
    expect(storage.readRaw("p")).toBe("null");
  });

  it("скидає чернетку, коли сторінка прихована", () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    try {
      storage.writeJSONDebounced("draft", { amount: 350 });
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(storage.readJSON("draft")).toBeNull();

      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(storage.readJSON("draft")).toEqual({ amount: 350 });
    } finally {
      visibility.mockRestore();
    }
  });

  it("removeItem скасовує pending write", () => {
    vi.useFakeTimers();
    storage.writeJSONDebounced("rm", "value", 500);
    storage.removeItem("rm");
    vi.advanceTimersByTime(1000);
    expect(localStorage.getItem("rm")).toBeNull();
  });
});

describe("createModuleStorage: ізоляція між модулями", () => {
  it("debounce-буфер одного модуля не впливає на інший", () => {
    vi.useFakeTimers();
    const a = createModuleStorage({ name: "a" });
    const b = createModuleStorage({ name: "b" });
    a.writeJSONDebounced("same", "A", 100);
    b.writeJSONDebounced("same", "B", 100);
    // b перезапише a, бо ключ один — але pending-стан ізольований.
    vi.advanceTimersByTime(101);
    // Останнє застосоване = B (оскільки обидва записали).
    expect(JSON.parse(localStorage.getItem("same")!)).toBe("B");
    a.flushPendingWrites();
    b.flushPendingWrites();
  });
});
