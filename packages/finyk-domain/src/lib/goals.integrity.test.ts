import { describe, expect, it } from "vitest";

import { calcMonthlyNeeded } from "./goals.js";

const now = new Date("2026-06-16T09:00:00Z");

describe("calcMonthlyNeeded: нечитана дата", () => {
  it("DD.MM.YYYY не дає NaN", () => {
    const r = calcMonthlyNeeded(10000, 0, "31.12.2026", now);
    expect(r.monthlyNeeded).toBeNull();
    expect(r.monthsLeft).toBeNull();
    expect(r.isOverdue).toBe(false);
  });
  it("у день дедлайну monthsLeft без -0 та NaN", () => {
    const r = calcMonthlyNeeded(10000, 0, "2026-06-16", now);
    expect(Number.isNaN(r.monthsLeft)).toBe(false);
    expect(Object.is(r.monthsLeft, -0)).toBe(false);
  });
});
