/**
 * Кеш першого кадру «Приховати суми»: до прогріву SQLite-кешу стан береться з
 * дзеркала. Дзеркало пише `refreshFinykSqliteState` (через
 * `writeBalanceFirstPaintMirror`), читач `isFinykBalanceHidden` лише читає.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STORAGE_KEYS } from "@sergeant/shared";
import {
  __resetBalanceFirstPaintMirrorForTests,
  isFinykBalanceHidden,
} from "./balanceVisibility";
import { safeReadStringLSDurable } from "@shared/lib/storage/storage";
import { writeBalanceFirstPaintMirror } from "./balanceMirror";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "./sqliteReader";

const FP = STORAGE_KEYS.FINYK_SHOW_BALANCE_FIRST_PAINT;

describe("balanceVisibility: дзеркало першого кадру", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetBalanceFirstPaintMirrorForTests();
    clearFinykSqliteCache();
  });
  afterEach(() => {
    clearFinykSqliteCache();
    __resetBalanceFirstPaintMirrorForTests();
    localStorage.clear();
  });

  it("холодний старт без жодних ознак: суми показані", () => {
    expect(isFinykBalanceHidden()).toBe(false);
  });

  it("читач не пише дзеркало (немає побічного ефекту під час рендеру)", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    expect(isFinykBalanceHidden()).toBe(true);
    expect(safeReadStringLSDurable(FP)).toBeNull();
  });

  it("холодний старт після запису дзеркала в стані «приховано»: суми ПРИХОВАНІ", () => {
    writeBalanceFirstPaintMirror(false);
    clearFinykSqliteCache();
    expect(isFinykBalanceHidden()).toBe(true);
  });

  it("дзеркало слідує за джерелом правди, коли режим вимкнули", () => {
    writeBalanceFirstPaintMirror(false);
    writeBalanceFirstPaintMirror(true);
    clearFinykSqliteCache();
    expect(isFinykBalanceHidden()).toBe(false);
  });

  it("рядка prefs нема (null): дзеркало не чіпається", () => {
    writeBalanceFirstPaintMirror(false);
    writeBalanceFirstPaintMirror(null);
    clearFinykSqliteCache();
    expect(isFinykBalanceHidden()).toBe(true);
  });

  it("стара LS-позначка «0» до появи дзеркала теж читається як приховано", () => {
    localStorage.setItem(STORAGE_KEYS.FINYK_SHOW_BALANCE, "0");
    expect(isFinykBalanceHidden()).toBe(true);
  });
});
