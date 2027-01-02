// @vitest-environment jsdom
// Status: Active
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  KV_LS_FALLBACK_JOURNAL_KEY as journal,
  noteLsFallbackWrite,
  readLsFallbackJournal,
  retireLsFallbackWrite,
  setLsFallbackSession,
} from "./kvLsFallbackJournal";

beforeEach(() => {
  localStorage.clear();
  setLsFallbackSession(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setLsFallbackSession(false);
});

describe("резервний журнал KV", () => {
  it.each(["{", '{"draft":true}', "null"])(
    "записує наступну зміну після пошкодженого журналу %s",
    (raw) => {
      localStorage.setItem(journal, raw);
      expect(readLsFallbackJournal(localStorage)).toEqual([]);
      noteLsFallbackWrite("draft");
      expect(readLsFallbackJournal(localStorage)).toEqual(["draft"]);
    },
  );

  it("зберігає рядкові ключі старого змішаного журналу без дублювання", () => {
    localStorage.setItem(journal, '[1,"draft",null,"second"]');
    noteLsFallbackWrite("draft");
    noteLsFallbackWrite(journal);
    expect(readLsFallbackJournal(localStorage)).toEqual(["draft", "second"]);
  });

  it("після підтвердженого видалення прибирає останній запис журналу", () => {
    localStorage.setItem(journal, '["draft"]');
    retireLsFallbackWrite(localStorage, "draft", null);
    expect(localStorage.getItem(journal)).toBeNull();
  });

  it("залишає значення, яке вже вилучила з журналу інша вкладка", () => {
    localStorage.setItem("draft", "new");
    localStorage.setItem(journal, '["second"]');
    retireLsFallbackWrite(localStorage, "draft", "new");
    expect(localStorage.getItem("draft")).toBe("new");
    expect(readLsFallbackJournal(localStorage)).toEqual(["second"]);
  });

  it("повторно читає журнал після відновлення заблокованого сховища", () => {
    localStorage.setItem("draft", "copy");
    localStorage.setItem(journal, '["draft"]');
    const denied = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new DOMException("Storage access denied", "SecurityError");
      });
    expect(() =>
      retireLsFallbackWrite(localStorage, "draft", "copy"),
    ).not.toThrow();
    denied.mockRestore();
    expect(readLsFallbackJournal(localStorage)).toEqual(["draft"]);
    expect(localStorage.getItem("draft")).toBe("copy");
  });

  it("переживає відсутнє сховище та помилку квоти під час запису", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(() => noteLsFallbackWrite("draft")).not.toThrow();
    vi.unstubAllGlobals();
    const full = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      });
    expect(() => noteLsFallbackWrite("draft")).not.toThrow();
    full.mockRestore();
    expect(readLsFallbackJournal(localStorage)).toEqual([]);
  });
});
