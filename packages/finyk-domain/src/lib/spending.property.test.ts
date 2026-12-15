import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { toKyivISODate } from "@sergeant/shared";

import { INTERNAL_TRANSFER_ID } from "../constants";
import type { RefundCredit } from "./refundNet";
import {
  calcFinykPeriodAggregate,
  calcFinykSpendingByDate,
  calcFinykSpendingTotal,
} from "./spending";
import {
  distributeRefundAcrossDays,
  netSpendWithRefunds,
} from "./refundNetSpend";

// Березень-квітень 2026: усередині лежить перехід на літній час (29.03).
const T0 = Date.UTC(2026, 2, 1) / 1000;
const SPAN = 61 * 86_400;
const CATS = ["food", "transport", "health", "shopping"] as const;

interface GenTx {
  id: string;
  amount: number;
  time: number;
  cat: (typeof CATS)[number];
}

const txListArb = (opts: { wholeHryvnia: boolean; maxLength?: number }) =>
  fc.uniqueArray(
    fc.record({
      id: fc.string({ minLength: 1, maxLength: 6 }),
      // Нуль і надходження теж: агрегатор мусить їх пропустити, а не впасти.
      amount: opts.wholeHryvnia
        ? fc.integer({ min: -50_000, max: 5_000 }).map((h) => h * 100)
        : fc.integer({ min: -5_000_000, max: 500_000 }),
      time: fc.integer({ min: T0, max: T0 + SPAN - 1 }),
      cat: fc.constantFrom(...CATS),
    }),
    { selector: (t) => t.id, maxLength: opts.maxLength ?? 40 },
  );

function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = seed >>> 0 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1_103_515_245) + 12_345) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** Незалежний оракул: копійки витрат по категоріях і мінус кредити, не нижче нуля. */
function oracleNetMinor(
  txs: readonly GenTx[],
  credits: readonly RefundCredit[],
): { total: number; byCat: Map<string, number> } {
  const byCat = new Map<string, number>();
  for (const t of txs) {
    if (t.amount >= 0) continue;
    byCat.set(t.cat, (byCat.get(t.cat) ?? 0) - t.amount);
  }
  const creditByCat = new Map<string, number>();
  for (const c of credits) {
    creditByCat.set(
      c.categoryId,
      (creditByCat.get(c.categoryId) ?? 0) + c.amountMinor,
    );
  }
  let total = 0;
  for (const [cat, spent] of byCat) {
    const net = Math.max(0, spent - (creditByCat.get(cat) ?? 0));
    byCat.set(cat, net);
    total += net;
  }
  return { total, byCat };
}

const creditsArb = fc.array(
  fc.record({
    txId: fc.string({ minLength: 1, maxLength: 4 }).map((s) => `r-${s}`),
    timeMs: fc.integer({ min: T0, max: T0 + SPAN - 1 }).map((s) => s * 1000),
    amountMinor: fc.integer({ min: 1, max: 3_000_000 }),
    categoryId: fc.constantFrom<string>(...CATS, "gifts"),
  }),
  { maxLength: 6 },
);

function catsOf(txs: readonly GenTx[]): Record<string, string> {
  return Object.fromEntries(txs.map((t) => [t.id, t.cat]));
}

function isCleanMoney(n: number): boolean {
  return Number.isFinite(n) && !Object.is(n, -0) && n >= 0;
}

describe("calcFinykSpendingTotal: збереження грошей", () => {
  it("дорівнює сумі модулів витрат без виключених, у копійках", () => {
    fc.assert(
      fc.property(
        txListArb({ wholeHryvnia: false }),
        fc.array(fc.nat(), { maxLength: 5 }),
        (txs, pick) => {
          const excluded = pick
            .map((i) => txs[i % Math.max(1, txs.length)]?.id)
            .filter((id): id is string => typeof id === "string");
          const ex = new Set(excluded);
          const expectedMinor = txs
            .filter((t) => !ex.has(t.id) && t.amount < 0)
            .reduce((s, t) => s - t.amount, 0);
          const total = calcFinykSpendingTotal(txs, {
            excludedTxIds: excluded,
          });
          expect(isCleanMoney(total)).toBe(true);
          expect(Math.round(total * 100)).toBe(expectedMinor);
        },
      ),
    );
  });

  it("не залежить від порядку операцій", () => {
    fc.assert(
      fc.property(
        txListArb({ wholeHryvnia: false }),
        fc.integer(),
        (txs, seed) => {
          const a = calcFinykSpendingTotal(txs);
          const b = calcFinykSpendingTotal(shuffled(txs, seed));
          expect(Math.round(b * 100)).toBe(Math.round(a * 100));
        },
      ),
    );
  });

  it("спліт: внутрішній переказ не витрата, решта часток рахується як є", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.array(
          fc.record({
            categoryId: fc.constantFrom("food", "health", INTERNAL_TRANSFER_ID),
            amount: fc.integer({ min: 1, max: 100_000 }).map((k) => k / 100),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        (minor, parts) => {
          const tx = { id: "s1", amount: -minor, time: T0 };
          const expected = parts
            .filter((p) => p.categoryId !== INTERNAL_TRANSFER_ID)
            .reduce((s, p) => s + Math.round(p.amount * 100), 0);
          const total = calcFinykSpendingTotal([tx], {
            txSplits: { s1: parts },
          });
          expect(Math.round(total * 100)).toBe(expected);
        },
      ),
    );
  });

  it("повернення: підсумок дорівнює сумі чистих категорій, жодна не нижче нуля", () => {
    fc.assert(
      fc.property(
        txListArb({ wholeHryvnia: false }),
        creditsArb,
        (txs, credits) => {
          const net = netSpendWithRefunds({
            transactions: txs,
            txCategories: catsOf(txs),
            refundCredits: credits,
          });
          const oracle = oracleNetMinor(txs, credits);
          expect(Math.round(net.netTotal * 100)).toBe(oracle.total);
          let sumCats = 0;
          for (const [cat, v] of Object.entries(net.netByCategory)) {
            expect(isCleanMoney(v)).toBe(true);
            expect(Math.round(v * 100)).toBe(oracle.byCat.get(cat) ?? 0);
            sumCats += Math.round(v * 100);
          }
          expect(sumCats).toBe(oracle.total);
          expect(Number.isSafeInteger(net.appliedTotalMinor)).toBe(true);
          expect(
            Object.values(net.appliedMinorByCategory).reduce(
              (s, v) => s + v,
              0,
            ),
          ).toBe(net.appliedTotalMinor);
        },
      ),
    );
  });
});

describe("calcFinykPeriodAggregate: кожна операція рівно в одному вікні", () => {
  it("розбиття осі часу на вікна зберігає суму, дохід і кількість", () => {
    fc.assert(
      fc.property(
        txListArb({ wholeHryvnia: true }),
        fc.uniqueArray(fc.integer({ min: 1, max: SPAN - 1 }), { maxLength: 6 }),
        (txs, cutsRaw) => {
          const cuts = [
            T0,
            ...cutsRaw.sort((a, b) => a - b).map((c) => T0 + c),
            T0 + SPAN,
          ];
          const categoryKey = (tx: { id: string }) =>
            catsOf(txs)[tx.id] ?? "other";
          const whole = calcFinykPeriodAggregate(txs, {
            start: T0 * 1000,
            end: (T0 + SPAN) * 1000,
            categoryKey,
          });
          let spent = 0;
          let income = 0;
          let count = 0;
          for (let i = 0; i + 1 < cuts.length; i++) {
            const part = calcFinykPeriodAggregate(txs, {
              start: (cuts[i] as number) * 1000,
              end: (cuts[i + 1] as number) * 1000,
              categoryKey,
            });
            spent += part.totalSpent;
            income += part.totalIncome;
            count += part.txCount;
            const byCat = Object.values(part.byCategory).reduce(
              (s, v) => s + v,
              0,
            );
            expect(byCat).toBe(part.totalSpent);
          }
          expect(spent).toBe(whole.totalSpent);
          expect(income).toBe(whole.totalIncome);
          expect(count).toBe(txs.length);
          expect(whole.txCount).toBe(txs.length);
        },
      ),
    );
  });

  it("з поверненнями: категорії сумуються в підсумок і не відʼємні", () => {
    fc.assert(
      fc.property(
        txListArb({ wholeHryvnia: true }),
        creditsArb,
        (txs, rawCredits) => {
          // Кредити кратні гривні: інакше округлення кошика до гривні легітимно
          // розводить суму категорій і підсумок на копійки.
          const credits = rawCredits.map((c) => ({
            ...c,
            amountMinor: Math.max(100, Math.round(c.amountMinor / 100) * 100),
          }));
          const cats = catsOf(txs);
          const agg = calcFinykPeriodAggregate(txs, {
            start: T0 * 1000,
            end: (T0 + SPAN) * 1000,
            categoryKey: (tx) => cats[tx.id] ?? "other",
            refundCredits: credits,
          });
          const oracle = oracleNetMinor(txs, credits);
          expect(agg.totalSpent * 100).toBe(oracle.total);
          for (const v of Object.values(agg.byCategory)) {
            expect(isCleanMoney(v)).toBe(true);
          }
          expect(Object.values(agg.byCategory).reduce((s, v) => s + v, 0)).toBe(
            agg.totalSpent,
          );
        },
      ),
    );
  });
});

// Один форматер на файл: `toKyivISODate` будує новий на кожен виклик.
const KYIV_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" });
const ALL_DAYS = new Set<string>();
for (let s = T0; s < T0 + SPAN; s += 3_600)
  ALL_DAYS.add(toKyivISODate(s * 1000));

describe("calcFinykSpendingByDate: стовпчики сходяться з карткою", () => {
  it("сума днів = total = calcFinykSpendingTotal, день не відʼємний", () => {
    fc.assert(
      fc.property(
        txListArb({ wholeHryvnia: true }),
        creditsArb,
        (txs, rawCredits) => {
          const credits = rawCredits.map((c) => ({
            ...c,
            amountMinor: Math.max(100, Math.round(c.amountMinor / 100) * 100),
          }));
          const txCategories = catsOf(txs);
          const byDate = calcFinykSpendingByDate(txs, {
            dateSet: ALL_DAYS,
            localDateKeyFn: (d) => KYIV_DAY.format(d),
            txCategories,
            refundCredits: credits,
          });
          const sumDays = Object.values(byDate.daily).reduce(
            (s, v) => s + v,
            0,
          );
          expect(sumDays).toBe(byDate.total);
          for (const v of Object.values(byDate.daily))
            expect(isCleanMoney(v)).toBe(true);
          const card = calcFinykSpendingTotal(txs, {
            txCategories,
            refundCredits: credits,
          });
          expect(byDate.total).toBe(Math.round(card));
          expect(byDate.total * 100).toBe(oracleNetMinor(txs, credits).total);
        },
      ),
    );
  });
});

describe("distributeRefundAcrossDays", () => {
  it("знімає рівно min(знятість, сума днів) копійок і жоден день не йде в мінус", () => {
    fc.assert(
      fc.property(
        fc.dictionary(
          fc
            .integer({ min: 1, max: 28 })
            .map((d) => `2026-02-${String(d).padStart(2, "0")}`),
          fc.integer({ min: 0, max: 1_000_000 }),
          { maxKeys: 10 },
        ),
        fc.dictionary(
          fc
            .integer({ min: 1, max: 28 })
            .map((d) => `2026-02-${String(d).padStart(2, "0")}`),
          fc.integer({ min: 0, max: 1_000_000 }),
          { maxKeys: 4 },
        ),
        fc.integer({ min: 0, max: 5_000_000 }),
        (dailyMinor, creditMinor, applied) => {
          const dailyUah = Object.fromEntries(
            Object.entries(dailyMinor).map(([k, v]) => [k, v / 100]),
          );
          const out = distributeRefundAcrossDays(
            dailyUah,
            creditMinor,
            applied,
          );
          const before = Object.values(dailyMinor).reduce((s, v) => s + v, 0);
          let after = 0;
          for (const [k, v] of Object.entries(out)) {
            const minor = Math.round(v * 100);
            expect(minor).toBeGreaterThanOrEqual(0);
            expect(minor).toBeLessThanOrEqual(dailyMinor[k] ?? 0);
            after += minor;
          }
          expect(Object.keys(out).sort()).toEqual(
            Object.keys(dailyMinor).sort(),
          );
          expect(before - after).toBe(Math.min(applied, before));
        },
      ),
    );
  });
});
