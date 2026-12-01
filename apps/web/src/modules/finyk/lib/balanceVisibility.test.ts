import { afterEach, describe, expect, it } from "vitest";
import { isFinykBalanceHidden, maskAmountsInText } from "./balanceVisibility";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "./sqliteReader";

describe("balanceVisibility", () => {
  afterEach(clearFinykSqliteCache);

  it("читає прапорець із SQLite-кешу: false = приховано", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    expect(isFinykBalanceHidden()).toBe(true);
    __setFinykSqliteStateCacheForTests({ showBalance: true });
    expect(isFinykBalanceHidden()).toBe(false);
  });

  it("маскує суми в тексті порад і лишає решту", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    expect(
      maskAmountsInText("Сьогодні 1\u00a0835 ₴, на 40% вище середнього"),
    ).toBe("Сьогодні ••••, на 40% вище середнього");
    expect(maskAmountsInText("Витрачено 800 ₴ з 1 000 ₴")).toBe(
      "Витрачено •••• з ••••",
    );
  });

  it("маскує копійки, вузький пробіл, $ і € та лишає текст без сум", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    expect(maskAmountsInText("Це 1 234,50 ₴. Встановити ліміт?")).toBe(
      "Це ••••. Встановити ліміт?",
    );
    expect(maskAmountsInText("Підписка 12.5 $ і €9,99 щомісяця")).toBe(
      "Підписка •••• і •••• щомісяця",
    );
    expect(maskAmountsInText("Зробити регулярним платежем?")).toBe(
      "Зробити регулярним платежем?",
    );
  });

  it("з увімкненим показом текст не чіпає", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: true });
    expect(maskAmountsInText("Сьогодні 280 ₴")).toBe("Сьогодні 280 ₴");
  });
});
