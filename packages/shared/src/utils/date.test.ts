import { describe, it, expect, vi } from "vitest";
import {
  deviceDayKey,
  deviceMondayStart,
  kyivCalendarDaysBetween,
  kyivDayEndMs,
  kyivDayStartMs,
  kyivHour,
  kyivMondayStartMs,
  toKyivISODate,
} from "./date";

describe("календар пристрою", () => {
  it("зберігає локальну дату опівночі й на початку року", () => {
    const midnight = new Date(2027, 0, 1, 0, 5);
    expect(deviceDayKey(midnight)).toBe("2027-01-01");
    expect(deviceDayKey(midnight.getTime() - 6 * 60_000)).toBe("2026-12-31");
  });

  it("відносить неділю до попереднього понеділка незалежно від року", () => {
    const start = new Date(2026, 11, 28, 0).getTime();
    expect(deviceMondayStart("2027-01-03T23:59:59")).toBe(start);
    expect(deviceMondayStart(start)).toBe(start);
    expect(deviceMondayStart(new Date("invalid date"))).toBeNaN();
  });

  it("використовує поточний час, якщо виклик не передав дату", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 4, 12));
    try {
      expect(deviceDayKey()).toBe("2027-01-04");
      expect(deviceMondayStart()).toBe(new Date(2027, 0, 4, 0).getTime());
      expect(kyivHour()).toBe(kyivHour(Date.now()));
      expect(kyivMondayStartMs()).toBe(kyivMondayStartMs(Date.now()));
    } finally {
      vi.useRealTimers();
    }
  });
});

// Входи — ЯВНІ UTC-моменти опівдні, а не `new Date(рік, місяць, день)`.
// Останнє дає локальну північ хоста, і на машині східніше за Київ (UTC+5 і
// далі) той самий момент у київському поясі падає на ПОПЕРЕДНЮ добу — тобто
// тест ловив би не форматування, а таймзону раннера. Полудень лишає запас у
// півдоби в обидва боки, тож жоден реальний офсет межу не перетинає.
describe("shared/lib/date – toKyivISODate", () => {
  it("formats a Date object with zero-padded month and day", () => {
    expect(toKyivISODate(new Date("2026-01-05T12:00:00Z"))).toBe("2026-01-05");
    expect(toKyivISODate(new Date("2026-09-09T12:00:00Z"))).toBe("2026-09-09");
    expect(toKyivISODate(new Date("2026-12-31T12:00:00Z"))).toBe("2026-12-31");
  });

  it("formats a numeric timestamp (milliseconds)", () => {
    const ms = Date.parse("2026-04-19T12:00:00Z");
    expect(toKyivISODate(ms)).toBe("2026-04-19");
  });

  it("formats an ISO date string (local timezone interpretation)", () => {
    // Construct from known local Date to avoid timezone divergence
    const d = new Date(2025, 6, 4); // 4 Jul 2025 local
    const iso = toKyivISODate(d.toISOString());
    // Result depends on UTC offset but must be a valid ISO date
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("returns 1970-01-01 for an invalid date string", () => {
    expect(toKyivISODate("not-a-date")).toBe("1970-01-01");
    expect(toKyivISODate("")).toBe("1970-01-01");
  });

  it("returns 1970-01-01 for NaN timestamp", () => {
    expect(toKyivISODate(NaN)).toBe("1970-01-01");
  });

  it("uses current date when called with no argument", () => {
    const before = toKyivISODate(new Date());
    const result = toKyivISODate();
    const after = toKyivISODate(new Date());
    // result must be within the same day as before/after
    expect(result >= before && result <= after).toBe(true);
  });

  it("handles year boundaries correctly", () => {
    expect(toKyivISODate(new Date("2024-12-31T12:00:00Z"))).toBe("2024-12-31");
    expect(toKyivISODate(new Date("2025-01-01T12:00:00Z"))).toBe("2025-01-01");
  });
});

// All expectations below are expressed as UTC instants so they hold under
// any host timezone — the helpers must be anchored to Europe/Kyiv only.
describe("shared/lib/date – kyivMondayStartMs", () => {
  // Mon 2026-06-08 00:00 Kyiv (EEST) = 2026-06-07T21:00:00Z.
  const MON_JUN_8 = Date.parse("2026-06-07T21:00:00Z");

  it("Sun 23:30 Kyiv still belongs to the previous week", () => {
    expect(kyivMondayStartMs("2026-06-07T20:30:00Z")).toBe(
      Date.parse("2026-05-31T21:00:00Z"), // Mon 2026-06-01 00:00 Kyiv
    );
  });

  it("Mon 00:30 Kyiv opens the new week", () => {
    expect(kyivMondayStartMs("2026-06-07T21:30:00Z")).toBe(MON_JUN_8);
  });

  it("перемикає тиждень фінансового звіту на київській півночі для входу Date", () => {
    const previousWeek = Date.parse("2026-12-27T22:00:00Z");
    const nextWeek = Date.parse("2027-01-03T22:00:00Z");

    expect(kyivMondayStartMs(new Date(nextWeek - 1))).toBe(previousWeek);
    expect(kyivMondayStartMs(new Date(nextWeek))).toBe(nextWeek);
  });

  it("is idempotent and Monday maps to itself", () => {
    expect(kyivMondayStartMs(MON_JUN_8)).toBe(MON_JUN_8);
    expect(kyivMondayStartMs(kyivMondayStartMs("2026-06-12T08:00:00Z"))).toBe(
      MON_JUN_8,
    );
  });

  it("spring-forward week (2026-03-23..29) is 167h and ends on time", () => {
    const monBefore = Date.parse("2026-03-22T22:00:00Z"); // Mon 23.03 00:00 EET
    const monAfter = Date.parse("2026-03-29T21:00:00Z"); // Mon 30.03 00:00 EEST
    // Sunday late evening after the DST jump still belongs to the DST week.
    expect(kyivMondayStartMs("2026-03-29T20:30:00Z")).toBe(monBefore);
    // First minutes of the next Kyiv Monday open the next week.
    expect(kyivMondayStartMs("2026-03-29T21:30:00Z")).toBe(monAfter);
    expect(monAfter - monBefore).toBe(167 * 60 * 60 * 1000);
  });

  it("fall-back week (2026-10-19..25) is 169h and ends on time", () => {
    const monBefore = Date.parse("2026-10-18T21:00:00Z"); // Mon 19.10 00:00 EEST
    const monAfter = Date.parse("2026-10-25T22:00:00Z"); // Mon 26.10 00:00 EET
    expect(kyivMondayStartMs("2026-10-25T21:30:00Z")).toBe(monBefore);
    expect(kyivMondayStartMs("2026-10-25T22:30:00Z")).toBe(monAfter);
    expect(monAfter - monBefore).toBe(169 * 60 * 60 * 1000);
  });

  it("returns NaN for unparseable input", () => {
    expect(kyivMondayStartMs("not-a-date")).toBeNaN();
  });
});

describe("shared/lib/date – kyivDayStartMs", () => {
  it("uses UTC+2 in winter", () => {
    expect(kyivDayStartMs("2026-01-15")).toBe(Date.UTC(2026, 0, 14, 22));
  });

  it("uses UTC+3 in summer", () => {
    expect(kyivDayStartMs("2026-07-15")).toBe(Date.UTC(2026, 6, 14, 21));
  });

  it("keeps the pre-transition offset on the spring-forward day", () => {
    // 2026-03-29 03:00 Kyiv jumps to 04:00; midnight is still UTC+2.
    expect(kyivDayStartMs("2026-03-29")).toBe(Date.UTC(2026, 2, 28, 22));
    expect(kyivDayStartMs("2026-03-30")).toBe(Date.UTC(2026, 2, 29, 21));
  });

  it("round-trips through toKyivISODate", () => {
    for (const key of [
      "2026-01-01",
      "2026-03-29",
      "2026-10-25",
      "2026-12-31",
    ]) {
      expect(toKyivISODate(kyivDayStartMs(key))).toBe(key);
    }
  });
});

describe("shared/lib/date – kyivDayEndMs", () => {
  it("is one ms before the next day's start, incl. 23h/25h DST days", () => {
    for (const [key, next] of [
      ["2026-01-15", "2026-01-16"],
      ["2026-03-29", "2026-03-30"], // 23-hour day
      ["2026-10-25", "2026-10-26"], // 25-hour day
    ] as const) {
      expect(kyivDayEndMs(key)).toBe(kyivDayStartMs(next) - 1);
      expect(toKyivISODate(kyivDayEndMs(key))).toBe(key);
    }
  });
});

describe("shared/lib/date – kyivCalendarDaysBetween", () => {
  it("counts Kyiv midnights crossed, not 24-hour windows", () => {
    // 23:30 Kyiv on the 14th vs 09:00 Kyiv on the 15th — 9.5h elapsed,
    // but a calendar day apart.
    const b = Date.UTC(2026, 0, 14, 21, 30); // Kyiv 23:30 (UTC+2)
    const a = Date.UTC(2026, 0, 15, 7, 0); // Kyiv 09:00
    expect(kyivCalendarDaysBetween(a, b)).toBe(1);
  });

  it("returns 0 within the same Kyiv day", () => {
    const b = Date.UTC(2026, 0, 15, 0, 0); // Kyiv 02:00
    const a = Date.UTC(2026, 0, 15, 20, 0); // Kyiv 22:00
    expect(kyivCalendarDaysBetween(a, b)).toBe(0);
  });

  it("is signed", () => {
    const b = Date.UTC(2026, 0, 15, 7, 0);
    const a = Date.UTC(2026, 0, 14, 21, 30);
    expect(kyivCalendarDaysBetween(a, b)).toBe(-1);
  });

  it("stays exact across a DST transition", () => {
    // Spring-forward week: 7 calendar days apart even though only
    // 167 hours elapse.
    const b = kyivDayStartMs("2026-03-27") + 12 * 3600_000;
    const a = kyivDayStartMs("2026-04-03") + 12 * 3600_000;
    expect(kyivCalendarDaysBetween(a, b)).toBe(7);
  });
});

describe("shared/lib/date – kyivHour", () => {
  it("віддає київську годину незалежно від пояса хоста (літо UTC+3)", () => {
    // 11:00 UTC = 14:00 за Києвом; 10:59 UTC = 13:59.
    expect(kyivHour(Date.parse("2026-07-15T11:00:00Z"))).toBe(14);
    expect(kyivHour(Date.parse("2026-07-15T10:59:00Z"))).toBe(13);
  });

  it("взимку UTC+2: той самий UTC-момент дає годиною менше", () => {
    expect(kyivHour(Date.parse("2026-01-15T12:00:00Z"))).toBe(14);
    expect(kyivHour(Date.parse("2026-01-15T11:59:00Z"))).toBe(13);
  });

  it("північ — це 0, а не 24", () => {
    expect(kyivHour(kyivDayStartMs("2026-07-15"))).toBe(0);
    expect(kyivHour(kyivDayStartMs("2026-01-15"))).toBe(0);
    expect(kyivHour(kyivDayEndMs("2026-07-15"))).toBe(23);
  });

  it("приймає Date і ISO-рядок, а на сміттєвий вхід віддає NaN", () => {
    const iso = "2026-07-15T21:30:00Z"; // 00:30 наступної доби за Києвом
    expect(kyivHour(new Date(iso))).toBe(0);
    expect(kyivHour(iso)).toBe(0);
    expect(kyivHour("not-a-date")).toBeNaN();
  });
});
