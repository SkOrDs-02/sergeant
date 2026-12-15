// @vitest-environment node
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CURRENCY } from "@sergeant/finyk-domain/constants";

import { getFinykDayPlan } from "./dayPlan";

const kyivParts = (ms: number) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Kyiv",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour") };
};

// "Now" anywhere 2024..2028 with extra weight on Kyiv month edges and the
// DST nights, where host-local vs Kyiv mistakes show up.
const nowArb = fc.oneof(
  fc.integer({ min: Date.UTC(2024, 0, 1), max: Date.UTC(2028, 11, 31) }),
  fc
    .tuple(
      fc.integer({ min: 2024, max: 2028 }),
      fc.integer({ min: 0, max: 11 }),
      fc.integer({ min: -3 * 3_600_000, max: 3 * 3_600_000 }),
    )
    .map(([y, m, delta]) => Date.UTC(y, m, 1) - 2 * 3_600_000 + delta),
  fc.constantFrom(
    Date.UTC(2024, 1, 29, 21, 59), // 2024-02-29 23:59 Kyiv, leap day
    Date.UTC(2026, 2, 29, 0, 30), // spring forward night
    Date.UTC(2026, 9, 25, 0, 30), // fall back night
  ),
);

const txAt = (id: string, ms: number, amount: number) => ({
  id,
  amount,
  description: "АТБ",
  mcc: 5411,
  currencyCode: CURRENCY.UAH,
  time: Math.floor(ms / 1000),
});

function plan(nowMs: number, transactions: unknown[], planExpense = 30_000) {
  return getFinykDayPlan({
    transactions: transactions as never,
    subscriptions: [],
    manualDebts: [],
    receivables: [],
    planExpense,
    nowMs,
  });
}

describe("getFinykDayPlan: властивості", () => {
  it("число скінченне, не відʼємне, не -0; днів стільки, скільки лишилось у київському місяці", () => {
    fc.assert(
      fc.property(
        nowArb,
        fc.array(fc.integer({ min: -5_000_000, max: 5_000_000 }), {
          maxLength: 10,
        }),
        fc.oneof(
          fc.integer({ min: -1000, max: 200_000 }),
          fc.double({ min: -10, max: 1e6, noNaN: true }),
        ),
        (nowMs, amounts, planExpense) => {
          const { y, m, d } = kyivParts(nowMs);
          const txs = amounts.map((a, i) =>
            txAt(`t${i}`, nowMs - i * 3_600_000, a),
          );
          const r = plan(nowMs, txs, planExpense);
          const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
          expect(r.remainingDays).toBe(daysInMonth - d + 1);
          expect(r.remainingDays).toBeGreaterThanOrEqual(1);
          if (r.dayPlan !== null) {
            expect(Number.isFinite(r.dayPlan)).toBe(true);
            expect(r.dayPlan).toBeGreaterThanOrEqual(0);
            expect(Object.is(r.dayPlan, -0)).toBe(false);
          }
          expect(Number.isFinite(r.todaySpent)).toBe(true);
          expect(r.todaySpent).toBeGreaterThanOrEqual(0);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("сьогоднішні витрати не рухають норму (ADR-0079), але йдуть у факт дня", () => {
    fc.assert(
      fc.property(
        nowArb,
        fc.integer({ min: 1, max: 2_000_000 }),
        (nowMs, spend) => {
          const { h } = kyivParts(nowMs);
          // A purchase earlier the same Kyiv day.
          const sameDayMs = nowMs - Math.min(h, 1) * 60_000;
          const base = plan(nowMs, []);
          const withToday = plan(nowMs, [txAt("today", sameDayMs, -spend)]);
          expect(withToday.dayPlan).toBe(base.dayPlan);
          expect(withToday.todaySpent).toBeGreaterThan(0);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("витрата минулого київського місяця не впливає на норму, навіть за годину до межі", () => {
    fc.assert(
      fc.property(
        nowArb,
        fc.integer({ min: 1, max: 2_000_000 }),
        (nowMs, spend) => {
          const { y, m } = kyivParts(nowMs);
          // 23:30 Kyiv on the last day of the previous month, found by walking
          // back from the 1st 00:00 Kyiv of the current month.
          let firstMs = Date.UTC(y, m - 1, 1, -3);
          while (kyivParts(firstMs).d !== 1 || kyivParts(firstMs).h !== 0)
            firstMs += 3_600_000;
          const lateLastMonth = firstMs - 30 * 60_000;
          expect(kyivParts(lateLastMonth).m).not.toBe(m);
          expect(
            plan(nowMs, [txAt("old", lateLastMonth, -spend)]).dayPlan,
          ).toBe(plan(nowMs, []).dayPlan);
        },
      ),
      { numRuns: 150 },
    );
  });

  it("більша минула витрата цього місяця ніколи не збільшує норму", () => {
    fc.assert(
      fc.property(
        nowArb,
        fc.integer({ min: 0, max: 2_000_000 }),
        fc.integer({ min: 0, max: 2_000_000 }),
        (nowMs, a, b) => {
          const { d } = kyivParts(nowMs);
          fc.pre(d > 1);
          const earlier = nowMs - 24 * 3_600_000;
          const lo = plan(nowMs, [txAt("p", earlier, -Math.min(a, b))]);
          const hi = plan(nowMs, [txAt("p", earlier, -Math.max(a, b))]);
          expect(hi.dayPlan!).toBeLessThanOrEqual(lo.dayPlan!);
        },
      ),
      { numRuns: 150 },
    );
  });
});
