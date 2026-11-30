import { describe, it, expect } from "vitest";
import { monthlyDayOf, startDateForMonthDay } from "./monthlyDay";

describe("monthlyDay", () => {
  it("читає число місяця з дати початку", () => {
    expect(monthlyDayOf("2026-03-17")).toBe(17);
  });

  it("нова звичка: найближча дата з числом не раніше сьогодні", () => {
    expect(startDateForMonthDay(20, "2026-11-29", true)).toBe("2026-12-20");
    expect(startDateForMonthDay(29, "2026-11-29", true)).toBe("2026-11-29");
    expect(startDateForMonthDay(5, "2026-12-29", true)).toBe("2027-01-05");
  });

  it("число 31 пропускає коротші місяці", () => {
    expect(startDateForMonthDay(31, "2026-11-29", true)).toBe("2026-12-31");
    expect(startDateForMonthDay(31, "2027-02-10", true)).toBe("2027-03-31");
  });

  it("наявна звичка: лишається в місяці поточної дати початку", () => {
    expect(startDateForMonthDay(10, "2026-03-17", false)).toBe("2026-03-10");
    expect(startDateForMonthDay(31, "2026-04-02", false)).toBe("2026-05-31");
  });

  it("лютий високосного року вміщує 29", () => {
    expect(startDateForMonthDay(29, "2028-02-01", true)).toBe("2028-02-29");
  });
});
