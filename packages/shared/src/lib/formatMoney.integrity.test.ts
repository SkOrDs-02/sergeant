import { describe, expect, it } from "vitest";

import { formatMoney, splitMoneyParts } from "./formatMoney";

describe("нуль після округлення без мінуса", () => {
  it("splitMoneyParts(-0.01) у цілих гривнях", () => {
    const p = splitMoneyParts(-0.01);
    expect(p.sign).toBe("");
    expect(p.integer).toBe("0");
  });
  it("splitMoneyParts(-0.01, signed) теж без знака", () => {
    expect(splitMoneyParts(0.01, { signed: true }).sign).toBe("");
  });
  it("formatMoney(-0.01) не дає −0", () => {
    expect(formatMoney(-0.01)).toBe("0 ₴");
    expect(formatMoney(0.001, { signed: true })).toBe("0 ₴");
  });
  it("справжній мінус зберігається", () => {
    expect(splitMoneyParts(-0.5, { minFractionDigits: 2 }).sign).toBe("−");
    expect(formatMoney(-1.4)).not.toBe("-0 ₴");
  });
});
