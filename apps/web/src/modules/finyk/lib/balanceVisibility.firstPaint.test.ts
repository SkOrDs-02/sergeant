/**
 * Кеш першого кадру «Приховати суми»: до прогріву SQLite-кешу стан береться з
 * дзеркала, яке модуль сам пише, коли бачить справжнє значення.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isFinykBalanceHidden } from "./balanceVisibility";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "./sqliteReader";

describe("balanceVisibility: дзеркало першого кадру", () => {
  beforeEach(() => {
    localStorage.clear();
    clearFinykSqliteCache();
  });
  afterEach(() => {
    clearFinykSqliteCache();
    localStorage.clear();
  });

  it("холодний старт без жодних ознак: суми показані", () => {
    expect(isFinykBalanceHidden()).toBe(false);
  });

  it("холодний старт після того, як режим бачили увімкненим: суми ПРИХОВАНІ", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    expect(isFinykBalanceHidden()).toBe(true); // прогрітий кеш пише дзеркало

    clearFinykSqliteCache(); // новий холодний старт: кеш порожній
    expect(isFinykBalanceHidden()).toBe(true);
  });

  it("дзеркало слідує за джерелом правди, коли режим вимкнули", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    isFinykBalanceHidden();
    __setFinykSqliteStateCacheForTests({ showBalance: true });
    expect(isFinykBalanceHidden()).toBe(false);

    clearFinykSqliteCache();
    expect(isFinykBalanceHidden()).toBe(false);
  });

  it("стара LS-позначка «0» до появи дзеркала теж читається як приховано", () => {
    localStorage.setItem("finyk_show_balance_v1", "0");
    expect(isFinykBalanceHidden()).toBe(true);
  });
});
