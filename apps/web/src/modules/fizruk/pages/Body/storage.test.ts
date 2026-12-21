// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryKVStore } from "@sergeant/shared/test-utils";
import { getActiveSqliteKvStore } from "../../../../core/db/kvStoreBoot";

vi.mock("../../../../core/db/kvStoreBoot", () => ({
  getActiveSqliteKvStore: vi.fn(() => null),
}));
import {
  JOURNAL_ENTRY_OPEN_PREFIX,
  JOURNAL_OPEN_STORAGE_KEY,
  TREND_STORAGE_PREFIX,
  readPersistedOpen,
  readTrendOpen,
  writePersistedOpen,
} from "./storage";

describe("Body/storage helpers", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.mocked(getActiveSqliteKvStore).mockReturnValue(null);
  });

  it("зберігає згортання журналу при зміні сховища й читає перемикання з іншої вкладки", () => {
    const kv = createMemoryKVStore();
    vi.mocked(getActiveSqliteKvStore).mockReturnValue(kv);
    writePersistedOpen(JOURNAL_OPEN_STORAGE_KEY, false);
    expect(kv.getString(JOURNAL_OPEN_STORAGE_KEY)).toBe("0");
    const entryKey = JOURNAL_ENTRY_OPEN_PREFIX + "synthetic";
    writePersistedOpen(entryKey, true);
    expect(kv.getString(entryKey)).toBe("1");
    expect(localStorage.getItem(entryKey)).toBeNull();
    expect(localStorage.getItem(JOURNAL_OPEN_STORAGE_KEY)).toBe("0");
    vi.mocked(getActiveSqliteKvStore).mockReturnValue(createMemoryKVStore());
    expect(readPersistedOpen(JOURNAL_OPEN_STORAGE_KEY, true)).toBe(false);
    localStorage.setItem(JOURNAL_OPEN_STORAGE_KEY, "1");
    vi.mocked(getActiveSqliteKvStore).mockReturnValue(kv);
    expect(readPersistedOpen(JOURNAL_OPEN_STORAGE_KEY, false)).toBe(true);
  });

  describe("readTrendOpen", () => {
    it("returns true only when the stored value is '1'", () => {
      localStorage.setItem(`${TREND_STORAGE_PREFIX}weight`, "1");
      expect(readTrendOpen("weight")).toBe(true);
    });
    it("returns false for any other / missing value", () => {
      expect(readTrendOpen("weight")).toBe(false);
      localStorage.setItem(`${TREND_STORAGE_PREFIX}weight`, "0");
      expect(readTrendOpen("weight")).toBe(false);
    });
  });

  describe("readPersistedOpen", () => {
    it("returns true / false for explicit '1' / '0'", () => {
      writePersistedOpen(JOURNAL_OPEN_STORAGE_KEY, true);
      expect(readPersistedOpen(JOURNAL_OPEN_STORAGE_KEY, false)).toBe(true);
      writePersistedOpen(JOURNAL_OPEN_STORAGE_KEY, false);
      expect(readPersistedOpen(JOURNAL_OPEN_STORAGE_KEY, true)).toBe(false);
    });

    it("falls back when no value is stored", () => {
      expect(readPersistedOpen("missing-key", true)).toBe(true);
      expect(readPersistedOpen("missing-key", false)).toBe(false);
    });
  });

  describe("writePersistedOpen", () => {
    it("persists '1' / '0' round-tripping with readPersistedOpen", () => {
      writePersistedOpen("k", true);
      expect(localStorage.getItem("k")).toBe("1");
      writePersistedOpen("k", false);
      expect(localStorage.getItem("k")).toBe("0");
    });
  });
});
