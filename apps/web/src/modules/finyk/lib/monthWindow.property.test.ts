import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  earliestKyivDayKey,
  filterToKyivDays,
  filterToKyivMonth,
  kyivMonthRangeIso,
  txEpochMs,
} from "./monthWindow";

// Independent oracle: the platform's own tz database, not our helpers.
const kyivFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Kyiv",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const kyivDay = (ms: number) => kyivFmt.format(new Date(ms));

// Seconds 2000-01-01 .. 2035-12-31, with extra weight on the DST switch
// nights and month edges where an off-by-one-hour bug would show.
const edgeSecondsArb = fc
  .tuple(
    fc.integer({ min: 2000, max: 2035 }),
    fc.integer({ min: 0, max: 11 }),
    fc.integer({ min: -4 * 3600, max: 4 * 3600 }),
  )
  .map(
    ([y, m, delta]) => Math.floor(Date.UTC(y, m, 1) / 1000) - 2 * 3600 + delta,
  );
const anySecondsArb = fc.integer({
  min: Math.floor(Date.UTC(2000, 0, 1) / 1000),
  max: Math.floor(Date.UTC(2035, 11, 31) / 1000),
});
const secondsArb = fc.oneof(edgeSecondsArb, anySecondsArb);

const monthPrefix = (y: number, m1: number) =>
  `${y}-${String(m1).padStart(2, "0")}`;

describe("monthWindow: межі Києва", () => {
  it("операція потрапляє рівно в той місяць, що каже київський календар", () => {
    fc.assert(
      fc.property(secondsArb, (time) => {
        const tx = { time };
        const day = kyivDay(time * 1000);
        const [y, m] = day.split("-").map(Number) as [number, number];
        const prev = m === 1 ? monthPrefix(y - 1, 12) : monthPrefix(y, m - 1);
        const next = m === 12 ? monthPrefix(y + 1, 1) : monthPrefix(y, m + 1);
        expect(filterToKyivMonth([tx], day.slice(0, 7))).toHaveLength(1);
        expect(filterToKyivMonth([tx], prev)).toHaveLength(0);
        expect(filterToKyivMonth([tx], next)).toHaveLength(0);
      }),
      { numRuns: 300 },
    );
  });

  it("вікна місяців стикуються без дір і накладань, від київської півночі", () => {
    for (let y = 2000; y <= 2035; y++) {
      for (let m = 1; m <= 12; m++) {
        const { from, to } = kyivMonthRangeIso(y, m);
        const fromMs = Date.parse(from);
        const toMs = Date.parse(to);
        expect(kyivDay(fromMs)).toBe(`${monthPrefix(y, m)}-01`);
        expect(kyivDay(fromMs - 1).slice(0, 7)).not.toBe(monthPrefix(y, m));
        expect(kyivDay(toMs - 1).slice(0, 7)).toBe(monthPrefix(y, m));
        const nextFrom =
          m === 12 ? kyivMonthRangeIso(y + 1, 1) : kyivMonthRangeIso(y, m + 1);
        expect(nextFrom.from).toBe(to);
      }
    }
  });

  it("filterToKyivMonth і kyivMonthRangeIso визначають той самий місяць", () => {
    fc.assert(
      fc.property(secondsArb, (time) => {
        const ms = time * 1000;
        const prefix = kyivDay(ms).slice(0, 7);
        const [y, m] = prefix.split("-").map(Number) as [number, number];
        const { from, to } = kyivMonthRangeIso(y, m);
        expect(Date.parse(from) <= ms && ms < Date.parse(to)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it("сусідні діапазони днів ділять множину операцій без втрат і дублів", () => {
    const dayKeyArb = fc
      .integer({ min: 0, max: 400 })
      .map((d) =>
        new Date(Date.UTC(2026, 0, 1) + d * 86_400_000)
          .toISOString()
          .slice(0, 10),
      );
    fc.assert(
      fc.property(
        fc.array(secondsArb, { maxLength: 60 }),
        dayKeyArb,
        dayKeyArb,
        dayKeyArb,
        (times, a, b, c) => {
          const [lo, mid, hi] = [a, b, c].sort() as [string, string, string];
          const txs = times.map((time, i) => ({ time, i }));
          const whole = filterToKyivDays(txs, lo, hi);
          const left = filterToKyivDays(txs, lo, mid);
          const nextDay = new Date(Date.parse(`${mid}T00:00:00Z`) + 86_400_000)
            .toISOString()
            .slice(0, 10);
          const right = filterToKyivDays(txs, nextDay, hi);
          const ids = [...left, ...right].map((t) => t.i).sort((x, y) => x - y);
          expect(ids).toEqual(whole.map((t) => t.i).sort((x, y) => x - y));
          for (const t of whole) {
            const k = kyivDay(t.time * 1000);
            expect(k >= lo && k <= hi).toBe(true);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe("monthWindow: сміття на вході", () => {
  const junkTxArb = fc.oneof(
    fc.constant(null),
    fc.constant(undefined),
    fc.record(
      {
        time: fc.oneof(
          fc.double(),
          fc.constantFrom(0, -1, Number.NaN, Infinity, -Infinity, -0),
          fc.integer(),
        ),
        date: fc.oneof(
          fc.string(),
          fc.constantFrom("", "not-a-date", "2026-13-45", "2026-02-30"),
        ),
      },
      { requiredKeys: [] },
    ),
  );

  it("не кидає, а рядок без придатної мітки часу не належить жодному місяцю", () => {
    fc.assert(
      fc.property(fc.array(junkTxArb, { maxLength: 20 }), (list) => {
        const txs = list as unknown as { time?: number; date?: string }[];
        const kept = filterToKyivMonth(txs, "2026-11");
        for (const tx of kept) {
          const ms = txEpochMs(tx);
          expect(ms).not.toBeNull();
          expect(Number.isFinite(ms)).toBe(true);
          expect(ms! > 0).toBe(true);
        }
        filterToKyivDays(txs, "2026-01-01", "2026-12-31");
        const earliest = earliestKyivDayKey([
          txs.filter(Boolean) as { time?: number; date?: string }[],
        ]);
        if (earliest !== null) expect(earliest).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }),
    );
  });

  it("нечисловий або нульовий час не стає 1970-м роком", () => {
    for (const time of [0, -5, Number.NaN, Infinity]) {
      expect(txEpochMs({ time })).toBeNull();
      expect(filterToKyivMonth([{ time }], "1970-01")).toHaveLength(0);
    }
  });
});
