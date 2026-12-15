import { describe, expect, it } from "vitest";

import { BackfillItemSchema } from "./historyFetch.js";
import { storableRow, storableText } from "./storableText.js";

const NUL = String.fromCharCode(0);
const HIGH = String.fromCharCode(0xd83c);
const LOW = String.fromCharCode(0xdf55);
const REPLACEMENT = String.fromCharCode(0xfffd);

describe("storableText", () => {
  it("вирізає U+0000 і замінює одинокий сурогат, пару не чіпає", () => {
    expect(storableText(`Ка${NUL}ва`)).toBe("Кава");
    expect(storableText(`Піца ${HIGH}`)).toBe(`Піца ${REPLACEMENT}`);
    expect(storableText(`${LOW}x`)).toBe(`${REPLACEMENT}x`);
    expect(storableText(`Піца ${HIGH}${LOW}`)).toBe(`Піца ${HIGH}${LOW}`);
  });

  it("storableRow чистить рядки на будь-якій глибині й лишає числа", () => {
    const page = [{ id: "a", time: 1, description: `x${NUL}`, n: { c: HIGH } }];
    expect(storableRow(page)).toEqual([
      { id: "a", time: 1, description: "x", n: { c: REPLACEMENT } },
    ]);
  });

  it("рядок виписки з обрізаним емодзі проходить схему бекфілу очищеним", () => {
    const parsed = BackfillItemSchema.safeParse({
      id: "tx1",
      time: 1_700_000_000,
      description: `Кав'ярня ${HIGH}`,
      amount: -100,
      operationAmount: -100,
      currencyCode: 980,
    });
    expect(parsed.success && parsed.data.description).toBe(
      `Кав'ярня ${REPLACEMENT}`,
    );
  });
});
