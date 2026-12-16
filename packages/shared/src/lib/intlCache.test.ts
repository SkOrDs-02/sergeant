import { afterEach, describe, expect, it, vi } from "vitest";
import { cachedDateTimeFormat, cachedNumberFormat } from "./intlCache";

describe("intlCache", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("без явного timeZone бере новий форматер, коли змінилась зона пристрою", () => {
    const offset = vi
      .spyOn(Date.prototype, "getTimezoneOffset")
      .mockReturnValue(-120);
    const kyivWinter = cachedDateTimeFormat("uk-UA", { day: "numeric" });
    expect(cachedDateTimeFormat("uk-UA", { day: "numeric" })).toBe(kyivWinter);
    offset.mockReturnValue(300);
    expect(cachedDateTimeFormat("uk-UA", { day: "numeric" })).not.toBe(
      kyivWinter,
    );
  });

  it("повертає той самий форматер для тих самих локалі й опцій", () => {
    const a = cachedDateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" });
    const b = cachedDateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" });
    expect(a).toBe(b);
    expect(cachedDateTimeFormat("en-CA", { timeZone: "UTC" })).not.toBe(a);
  });

  it("форматує так само, як свіжий Intl-форматер", () => {
    const d = new Date(Date.UTC(2026, 11, 15, 22, 30));
    const opts = { timeZone: "Europe/Kyiv" } as const;
    expect(cachedDateTimeFormat("en-CA", opts).format(d)).toBe(
      new Intl.DateTimeFormat("en-CA", opts).format(d),
    );
    expect(cachedNumberFormat("uk-UA").format(1234567.5)).toBe(
      (1234567.5).toLocaleString("uk-UA"),
    );
  });

  it("розрізняє NumberFormat за опціями", () => {
    const a = cachedNumberFormat("uk-UA", { maximumFractionDigits: 0 });
    const b = cachedNumberFormat("uk-UA", { maximumFractionDigits: 2 });
    expect(a).not.toBe(b);
    expect(a.format(1.567)).toBe("2");
  });
});
