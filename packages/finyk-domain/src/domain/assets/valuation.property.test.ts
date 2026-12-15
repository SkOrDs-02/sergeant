import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { AssetEvent, DepositParams } from "./types";
import {
  addMonthsKey,
  assetInvestedMinor,
  dateKeyFromDay,
  dayNumber,
  depositValueMinor,
  ovdpCouponWindow,
} from "./valuation";

// 2020-2034: три високосні лютого, кінці місяців 28-31.
const dayArb = fc.integer({
  min: dayNumber("2020-01-01") as number,
  max: dayNumber("2034-12-31") as number,
});
const keyArb = dayArb.map(dateKeyFromDay);

const depositArb = fc.record({
  ratePct: fc.integer({ min: 0, max: 3_000 }).map((b) => b / 100),
  taxPct: fc.constantFrom(0, 19.5, 23),
  capitalization: fc.constantFrom<DepositParams["capitalization"]>(
    "monthly",
    "end",
    "payout",
  ),
  startDay: dayArb,
  termDays: fc.option(fc.integer({ min: 1, max: 2_000 }), { nil: undefined }),
  contributions: fc.array(
    fc.record({
      offset: fc.integer({ min: 0, max: 900 }),
      amountMinor: fc.integer({ min: 1, max: 100_000_000 }),
    }),
    { minLength: 1, maxLength: 5 },
  ),
});

function depositOf(d: {
  ratePct: number;
  taxPct: number;
  capitalization: DepositParams["capitalization"];
  startDay: number;
  termDays?: number | undefined;
  contributions: { offset: number; amountMinor: number }[];
}) {
  const events: AssetEvent[] = d.contributions.map((c, i) => ({
    id: `c${i}`,
    type: "contribution",
    date: dateKeyFromDay(d.startDay + c.offset),
    amountMinor: c.amountMinor,
  }));
  return {
    events,
    deposit: {
      ratePct: d.ratePct,
      taxPct: d.taxPct,
      capitalization: d.capitalization,
      startDate: dateKeyFromDay(d.startDay),
      endDate:
        d.termDays === undefined
          ? null
          : dateKeyFromDay(d.startDay + d.termDays),
    },
  };
}

describe("addMonthsKey", () => {
  it("день затискається до кінця місяця, а якір повертає його назад", () => {
    fc.assert(
      fc.property(
        keyArb,
        fc.integer({ min: -240, max: 240 }),
        (key, months) => {
          const anchor = Number(key.slice(8));
          const moved = addMonthsKey(key, months, anchor) as string;
          expect(dayNumber(moved)).not.toBeNull();
          const [y, m] = moved.split("-").map(Number) as [number, number];
          const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
          expect(Number(moved.slice(8))).toBe(Math.min(anchor, last));
          expect(addMonthsKey(moved, -months, anchor)).toBe(key);
        },
      ),
    );
  });
});

describe("depositValueMinor", () => {
  it("ціле число копійок, не менше вкладеного, не спадає з часом", () => {
    fc.assert(
      fc.property(
        depositArb,
        fc.integer({ min: 0, max: 3_000 }),
        fc.integer({ min: 1, max: 400 }),
        (d, at, step) => {
          const asset = depositOf(d);
          const today = dateKeyFromDay(d.startDay + at);
          const later = dateKeyFromDay(d.startDay + at + step);
          const v = depositValueMinor(asset, today);
          const w = depositValueMinor(asset, later);
          expect(Number.isSafeInteger(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(assetInvestedMinor(asset, today));
          expect(w).toBeGreaterThanOrEqual(v);
        },
      ),
    );
  });

  it("нульова ставка: вартість дорівнює вкладеному", () => {
    fc.assert(
      fc.property(depositArb, fc.integer({ min: 0, max: 3_000 }), (d, at) => {
        const asset = depositOf({ ...d, ratePct: 0 });
        const today = dateKeyFromDay(d.startDay + at);
        expect(depositValueMinor(asset, today)).toBe(
          assetInvestedMinor(asset, today),
        );
      }),
    );
  });
});

describe("ovdpCouponWindow", () => {
  it("остання купонна дата не пізніше сьогодні, наступна пізніше, між ними один крок", () => {
    fc.assert(
      fc.property(
        keyArb,
        fc.integer({ min: 1, max: 3_000 }),
        fc.constantFrom(1, 2, 4, 12),
        (today, toMaturity, perYear) => {
          const maturityDate = dateKeyFromDay(
            (dayNumber(today) as number) + toMaturity,
          );
          const w = ovdpCouponWindow(
            {
              nominalMinor: 100_000,
              couponRatePct: 15,
              couponsPerYear: perYear,
              maturityDate,
              taxPct: 0,
            },
            today,
          );
          expect(w).not.toBeNull();
          const { last, next } = w as { last: string; next: string };
          expect(last <= today && today < next).toBe(true);
          expect(next <= maturityDate).toBe(true);
          const step = 12 / perYear;
          expect(addMonthsKey(last, step, Number(maturityDate.slice(8)))).toBe(
            next,
          );
        },
      ),
    );
  });
});
