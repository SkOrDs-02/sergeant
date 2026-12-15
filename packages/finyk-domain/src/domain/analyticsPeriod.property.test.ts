import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { toKyivISODate } from "@sergeant/shared";

import {
  comparisonWindow,
  monthKeysOf,
  periodDays,
  periodOf,
  periodWindow,
  rangePeriod,
  shiftPeriod,
  type CalendarPeriodKind,
} from "./analyticsPeriod";
import { shiftDayKey } from "./weekSlices";

// 1999-2041: кілька високосних, вікових переходів і кінців року.
const dayKeyArb = fc
  .integer({
    min: Date.UTC(1999, 0, 1) / 86_400_000,
    max: Date.UTC(2041, 11, 31) / 86_400_000,
  })
  .map((d) => new Date(d * 86_400_000).toISOString().slice(0, 10));
const kindArb = fc.constantFrom<CalendarPeriodKind>("week", "month", "year");
const HOUR = 3_600_000;

describe("календарні періоди вкривають вісь без дірок і накладань", () => {
  it("наступний період починається рівно наступного дня після кінця", () => {
    fc.assert(
      fc.property(
        kindArb,
        dayKeyArb,
        fc.integer({ min: -30, max: 30 }),
        (kind, day, steps) => {
          const p = shiftPeriod(periodOf(kind, day), steps);
          const next = shiftPeriod(p, 1);
          expect(next.fromKey).toBe(shiftDayKey(p.toKey, 1));
          expect(periodWindow(next).startMs).toBe(periodWindow(p).endMs);
        },
      ),
    );
  });

  it("день належить своєму періоду, а довжина календарна", () => {
    fc.assert(
      fc.property(kindArb, dayKeyArb, (kind, day) => {
        const p = periodOf(kind, day);
        expect(p.fromKey <= day && day <= p.toKey).toBe(true);
        const n = periodDays(p);
        if (kind === "week") expect(n).toBe(7);
        if (kind === "month") {
          const [y, m] = day.split("-").map(Number) as [number, number];
          expect(n).toBe(new Date(Date.UTC(y, m, 0)).getUTCDate());
        }
        if (kind === "year") {
          const y = Number(day.slice(0, 4));
          const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
          expect(n).toBe(leap ? 366 : 365);
        }
      }),
    );
  });

  it("тиждень починається з понеділка", () => {
    fc.assert(
      fc.property(dayKeyArb, (day) => {
        expect(
          new Date(`${periodOf("week", day).fromKey}T12:00:00Z`).getUTCDay(),
        ).toBe(1);
      }),
    );
  });

  it("вікно це київські опівночі: перший і останній мс у потрібних днях", () => {
    fc.assert(
      fc.property(kindArb, dayKeyArb, (kind, day) => {
        const w = periodWindow(periodOf(kind, day));
        expect(toKyivISODate(w.startMs)).toBe(w.fromKey);
        expect(toKyivISODate(w.startMs - 1)).toBe(shiftDayKey(w.fromKey, -1));
        expect(toKyivISODate(w.endMs - 1)).toBe(w.toKey);
        expect(toKyivISODate(w.endMs)).toBe(shiftDayKey(w.toKey, 1));
        // Тривалість у годинах: 24 на день ± один перехід часу на період.
        const hours = (w.endMs - w.startMs) / HOUR;
        const days = periodDays(w);
        expect(Math.abs(hours - days * 24)).toBeLessThanOrEqual(1);
      }),
    );
  });

  it("діапазон: зсув назад і вперед повертає той самий діапазон, сусіди стикуються", () => {
    fc.assert(
      fc.property(
        dayKeyArb,
        dayKeyArb,
        fc.integer({ min: -5, max: 5 }),
        (a, b, k) => {
          const p = rangePeriod(a, b);
          const moved = shiftPeriod(p, k);
          expect(periodDays(moved)).toBe(periodDays(p));
          expect(shiftPeriod(moved, -k)).toEqual(p);
          expect(shiftPeriod(p, -1).toKey).toBe(shiftDayKey(p.fromKey, -1));
        },
      ),
    );
  });
});

describe("comparisonWindow", () => {
  it("порівняння незавершеного періоду має стільки ж днів, скільки минуло", () => {
    fc.assert(
      fc.property(kindArb, dayKeyArb, (kind, today) => {
        const p = periodOf(kind, today);
        const cw = comparisonWindow(p, today);
        const prev = shiftPeriod(p, -1);
        expect(cw.fromKey).toBe(prev.fromKey);
        expect(cw.toKey <= prev.toKey).toBe(true);
        const elapsed = periodDays({ fromKey: p.fromKey, toKey: today });
        if (cw.partial) {
          expect(periodDays(cw)).toBe(Math.min(elapsed, periodDays(prev)));
        } else {
          expect(cw.toKey).toBe(prev.toKey);
        }
        expect(cw.endMs).toBeLessThanOrEqual(periodWindow(p).startMs);
      }),
    );
  });
});

describe("monthKeysOf", () => {
  it("місяці відрізка йдуть підряд без пропусків, від першого до останнього", () => {
    fc.assert(
      fc.property(dayKeyArb, dayKeyArb, (a, b) => {
        const p = rangePeriod(a, b);
        const months = monthKeysOf(p.fromKey, p.toKey);
        expect(months[0]).toBe(p.fromKey.slice(0, 7));
        expect(months[months.length - 1]).toBe(p.toKey.slice(0, 7));
        for (let i = 1; i < months.length; i++) {
          const next = periodOf("month", `${months[i - 1]}-15`);
          expect(months[i]).toBe(shiftDayKey(next.toKey, 1).slice(0, 7));
        }
      }),
    );
  });
});
