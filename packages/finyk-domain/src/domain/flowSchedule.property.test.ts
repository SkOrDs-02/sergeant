import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { kyivDayStartMs, toKyivISODate } from "@sergeant/shared";

import {
  buildFinykFlowSchedule,
  getSubscriptionDueDate,
  getSubscriptionNextBillingDate,
  subscriptionCycle,
} from "./flowSchedule";
import type { SubscriptionPeriod } from "./subscriptionUtils";

// 2023-2029: високосний 2024 і 2028, переходи часу кожного березня й жовтня.
const nowArb = fc.integer({
  min: Date.UTC(2023, 0, 1),
  max: Date.UTC(2029, 11, 31),
});
const dayArb = fc.integer({ min: 1, max: 31 });
const DAY = 86_400_000;

/** Київський день, який дата несе в локальних полях (контракт модуля). */
function keyOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function daysBetween(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / DAY,
  );
}

function daysInMonth(key: string): number {
  const [y, m] = key.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const STEP: Record<SubscriptionPeriod, number> = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};
const MAX_GAP_DAYS: Record<SubscriptionPeriod, number> = {
  monthly: 31,
  quarterly: 92,
  yearly: 366,
};

describe("getSubscriptionNextBillingDate", () => {
  it("місячна: не в минулому, не далі одного циклу, день затиснутий до кінця місяця", () => {
    fc.assert(
      fc.property(dayArb, nowArb, (billingDay, nowMs) => {
        const today = toKyivISODate(nowMs);
        const due = keyOf(
          getSubscriptionNextBillingDate(billingDay, new Date(nowMs)),
        );
        const gap = daysBetween(due, today);
        expect(gap).toBeGreaterThanOrEqual(0);
        expect(gap).toBeLessThanOrEqual(31);
        expect(Number(due.slice(8))).toBe(
          Math.min(billingDay, daysInMonth(due)),
        );
      }),
    );
  });

  it("квартальна й річна з якорем: місяць у ритмі якоря, не далі одного періоду", () => {
    fc.assert(
      fc.property(
        dayArb,
        nowArb,
        fc.constantFrom<SubscriptionPeriod>("quarterly", "yearly"),
        fc.integer({ min: 1, max: 12 }),
        (billingDay, nowMs, period, billingMonth) => {
          const today = toKyivISODate(nowMs);
          const due = keyOf(
            getSubscriptionNextBillingDate(billingDay, new Date(nowMs), {
              period,
              billingMonth,
            }),
          );
          const gap = daysBetween(due, today);
          expect(gap).toBeGreaterThanOrEqual(0);
          expect(gap).toBeLessThanOrEqual(MAX_GAP_DAYS[period]);
          const month = Number(due.slice(5, 7));
          expect(
            (((month - billingMonth) % STEP[period]) + STEP[period]) %
              STEP[period],
          ).toBe(0);
          expect(Number(due.slice(8))).toBe(
            Math.min(billingDay, daysInMonth(due)),
          );
        },
      ),
    );
  });
});

describe("getSubscriptionDueDate: оплачений цикл", () => {
  it("списання, що закрило поточний цикл, переносить дату рівно на наступний", () => {
    fc.assert(
      fc.property(
        dayArb,
        nowArb,
        fc.constantFrom<SubscriptionPeriod>("monthly", "quarterly", "yearly"),
        fc.integer({ min: 1, max: 12 }),
        (billingDay, nowMs, period, billingMonth) => {
          const now = new Date(nowMs);
          const cadence = { period, billingMonth };
          const { due, closesFromMs } = subscriptionCycle(
            billingDay,
            now,
            null,
            cadence,
          );
          // Найпізніше можливе списання циклу: сьогодні о київській 00:00.
          const paidAt = Math.max(
            closesFromMs,
            kyivDayStartMs(toKyivISODate(nowMs)),
          );
          const next = keyOf(
            getSubscriptionDueDate(
              billingDay,
              now,
              Math.ceil(paidAt / 1000),
              cadence,
            ),
          );
          const gap = daysBetween(next, keyOf(due));
          expect(gap).toBeGreaterThan(0);
          expect(gap).toBeLessThanOrEqual(MAX_GAP_DAYS[period]);
          // Давнє списання цикл не закриває.
          const old = keyOf(
            getSubscriptionDueDate(
              billingDay,
              now,
              Math.floor((closesFromMs - DAY) / 1000),
              cadence,
            ),
          );
          expect(old).toBe(keyOf(due));
        },
      ),
    );
  });

  it("межа циклу лежить між попередньою датою і поточною", () => {
    fc.assert(
      fc.property(dayArb, nowArb, (billingDay, nowMs) => {
        const { due, closesFromMs } = subscriptionCycle(
          billingDay,
          new Date(nowMs),
          null,
        );
        const dueStart = kyivDayStartMs(keyOf(due));
        expect(closesFromMs).toBeLessThan(dueStart);
        expect(dueStart - closesFromMs).toBeGreaterThanOrEqual(13 * DAY);
        expect(dueStart - closesFromMs).toBeLessThanOrEqual(16 * DAY);
      }),
    );
  });

  it.each([
    {
      label: "річна підписка, оплачена за два дні до січневого списання",
      billingDay: 1,
      now: "2026-01-05T10:00:00Z",
      charge: "2025-12-30T10:00:00Z",
      cadence: { period: "yearly" },
      expected: "2027-01-01",
    },
    {
      label: "квартальна підписка і списання вже на наступну добу за Києвом",
      billingDay: 2,
      now: "2026-04-01T10:00:00Z",
      charge: "2026-03-30T21:30:00Z",
      cadence: { period: "quarterly" },
      expected: "2026-07-02",
    },
    {
      label: "списання за три дні до наступного місячного якоря",
      billingDay: 2,
      now: "2026-04-01T10:00:00Z",
      charge: "2026-03-30T10:00:00Z",
      cadence: { period: "quarterly" },
      expected: "2026-06-02",
    },
    {
      label: "явно заданий місяць списання",
      billingDay: 1,
      now: "2026-01-05T10:00:00Z",
      charge: "2025-12-30T10:00:00Z",
      cadence: { period: "yearly", billingMonth: 12 },
      expected: "2026-12-01",
    },
  ] as const)(
    "задає наступну дату: $label",
    ({ billingDay, now, charge, cadence, expected }) => {
      const due = getSubscriptionDueDate(
        billingDay,
        new Date(now),
        Date.parse(charge) / 1000,
        cadence,
      );
      expect(keyOf(due)).toBe(expected);
    },
  );
});

describe("розклад потоків не залежить від поясу пристрою", () => {
  const original = process.env["TZ"];
  afterAll(() => {
    if (original === undefined) delete process.env["TZ"];
    else process.env["TZ"] = original;
  });

  const ZONES = [
    "UTC",
    "Europe/Kyiv",
    "America/Los_Angeles",
    "Pacific/Kiritimati",
    "America/Santiago",
    "Asia/Kathmandu",
  ];

  it("dueDayKey і daysLeft однакові в усіх поясах", () => {
    fc.assert(
      fc.property(
        nowArb,
        fc.array(
          fc.record({
            billingDay: dayArb,
            period: fc.constantFrom<SubscriptionPeriod | undefined>(
              undefined,
              "quarterly",
              "yearly",
            ),
            billingMonth: fc.option(fc.integer({ min: 1, max: 12 }), {
              nil: undefined,
            }),
            paidDaysAgo: fc.option(fc.integer({ min: 0, max: 400 }), {
              nil: undefined,
            }),
          }),
          { minLength: 1, maxLength: 4 },
        ),
        fc.integer({ min: -40, max: 40 }),
        (nowMs, subs, debtInDays) => {
          const transactions = subs.flatMap((s, i) =>
            s.paidDaysAgo === undefined
              ? []
              : [
                  {
                    id: `t${i}`,
                    amount: -9_900,
                    time: Math.floor((nowMs - s.paidDaysAgo * DAY) / 1000),
                  },
                ],
          );
          const input = {
            subscriptions: subs.map((s, i) => ({
              id: `s${i}`,
              billingDay: s.billingDay,
              period: s.period,
              billingMonth: s.billingMonth,
              linkedTxId: s.paidDaysAgo === undefined ? undefined : `t${i}`,
              expectedAmount: 9_900,
            })),
            manualDebts: [
              {
                id: "d",
                amount: 0,
                totalAmount: 100,
                dueDate: toKyivISODate(nowMs + debtInDays * DAY),
              },
            ],
            transactions,
            nowMs,
          };
          const results = ZONES.map((zone) => {
            process.env["TZ"] = zone;
            const s = buildFinykFlowSchedule(input);
            return [...s.subscriptionFlows, ...s.debtOutFlows].map(
              (f) => `${f.id}@${f.dueDayKey}/${f.daysLeft}`,
            );
          });
          for (const r of results.slice(1)) expect(r).toEqual(results[0]);
          const debt = results[0]?.find((r) => r.startsWith("debt-d@"));
          // daysLeft рахується в календарних днях Києва: через перехід часу
          // зсув на n діб по 24 год може дати n±1 календарний день.
          const dueKey = toKyivISODate(nowMs + debtInDays * DAY);
          const calendarDays =
            (Date.parse(dueKey) - Date.parse(toKyivISODate(nowMs))) / DAY;
          expect(debt).toBe(`debt-d@${dueKey}/${calendarDays}`);
        },
      ),
      {
        numRuns: 60,
        // 23:00 за Києвом, борг за 34 доби до того: між датами перехід на зимовий час.
        examples: [
          [
            1_795_813_200_000,
            [
              {
                billingDay: 1,
                period: undefined,
                billingMonth: undefined,
                paidDaysAgo: undefined,
              },
            ],
            -34,
          ],
        ],
      },
    );
  });

  // Stryker жорстко запускає Vitest у worker threads, а там `process.env` лише
  // копія і пояс процесу не міняється. Звичайний прогін цю перевірку не минає.
  it.skipIf(process.env["STRYKER_MUTATOR_WORKER"] !== undefined)(
    "зміна поясу в цьому процесі справді діє (інакше тест вище нічого не міряє)",
    () => {
      process.env["TZ"] = "Pacific/Kiritimati";
      const east = new Date(0).getTimezoneOffset();
      process.env["TZ"] = "America/Los_Angeles";
      const west = new Date(0).getTimezoneOffset();
      expect(east).not.toBe(west);
    },
  );
});
