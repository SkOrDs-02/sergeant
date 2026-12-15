import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { INTERNAL_TRANSFER_ID } from "../constants";
import {
  computeCategorySpendIndex,
  getMonthlySummary,
} from "../domain/selectors";
import type { Transaction } from "../domain/types";
import { calcForecast } from "./forecastEngine";
import {
  calcLimitCategoryBreakdown,
  calcLimitCategorySpent,
} from "./limitCategorySpend";
import { calcFinykSpendingTotal } from "./spending";

const T0 = Date.UTC(2026, 4, 3, 9) / 1000;
const CATS = ["food", "transport", "health"] as const;

// Частки спліту лежать у JSONB і в бекапах; `sanitizeTxSplitList` існує саме
// тому, що в них траплялись рядки, NaN і відʼємні значення.
const junkSplitAmount = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.integer({ min: 1, max: 50_000 }).map((k) => k / 100),
  },
  {
    weight: 1,
    arbitrary: fc.integer({ min: 1, max: 500 }).map((h) => String(h)),
  },
  { weight: 1, arbitrary: fc.integer({ min: -500, max: 0 }) },
  { weight: 1, arbitrary: fc.constantFrom(Number.NaN, null, undefined) },
);

const scenarioArb = fc
  .uniqueArray(
    fc.record({
      id: fc.string({ minLength: 1, maxLength: 5 }),
      amount: fc.integer({ min: -2_000_000, max: -1 }),
      cat: fc.constantFrom(...CATS),
      parts: fc.option(
        fc.array(
          fc.record({
            categoryId: fc.constantFrom(...CATS, INTERNAL_TRANSFER_ID),
            amount: junkSplitAmount,
          }),
          { minLength: 1, maxLength: 4 },
        ),
        { nil: undefined },
      ),
    }),
    { selector: (t) => t.id, maxLength: 25 },
  )
  .map((rows) => ({
    txs: rows.map((r, i) => ({
      id: r.id,
      amount: r.amount,
      time: T0 + i * 60,
    })),
    txCategories: Object.fromEntries(rows.map((r) => [r.id, r.cat])),
    txSplits: Object.fromEntries(
      rows.filter((r) => r.parts).map((r) => [r.id, r.parts as unknown[]]),
    ),
  }));

const minor = (uah: number) => Math.round(uah * 100);

describe("одна правда про витрати: ліміт, пай категорій і підсумок місяця", () => {
  it("на тих самих операціях і сплітах усі екрани бачать ту саму суму", () => {
    fc.assert(
      fc.property(scenarioArb, ({ txs, txCategories, txSplits }) => {
        const overview = calcFinykSpendingTotal(txs, { txSplits });
        const summary = getMonthlySummary(txs as unknown as Transaction[], {
          txSplits: txSplits as never,
        });
        const pie = computeCategorySpendIndex(txs as unknown as Transaction[], {
          txSplits: txSplits as never,
          txCategories,
        });
        const limit = calcLimitCategorySpent(
          txs,
          [...CATS],
          txCategories,
          txSplits,
        );

        expect(typeof pie.totalSpent).toBe("number");
        expect(typeof limit).toBe("number");
        expect(minor(summary.spentMinor / 100)).toBe(minor(overview));
        expect(minor(pie.totalSpent)).toBe(minor(overview));
        expect(minor(limit)).toBe(minor(overview));
        for (const v of Object.values(pie.catSpend)) {
          expect(typeof v).toBe("number");
          expect(v).toBeGreaterThanOrEqual(0);
        }
      }),
    );
  });

  it("прогноз ліміту бачить ту саму витрату, що й ліміт", () => {
    fc.assert(
      fc.property(scenarioArb, ({ txs, txCategories, txSplits }) => {
        const today = new Date((T0 + 30 * 60) * 1000);
        const forecast = calcForecast(
          txs,
          CATS.map((categoryId) => ({ categoryId, limit: 1_000_000 })),
          today,
          txCategories,
          txSplits as never,
        );
        for (const row of forecast) {
          const limit = calcLimitCategorySpent(
            txs,
            row.categoryId,
            txCategories,
            txSplits,
          );
          expect(typeof row.spent).toBe("number");
          // Обидва округлюють свою суму самі, тож лише межа половини гривні.
          expect(Math.abs(row.spent - limit)).toBeLessThanOrEqual(0.5 + 1e-9);
          expect(Number.isFinite(row.forecast)).toBe(true);
        }
      }),
    );
  });
});

describe("calcLimitCategoryBreakdown", () => {
  it("розбивка комбо-ліміту сумується в його факт, кожна частка не відʼємна", () => {
    fc.assert(
      fc.property(
        scenarioArb,
        fc.uniqueArray(fc.constantFrom(...CATS), {
          minLength: 1,
          maxLength: 3,
        }),
        ({ txs, txCategories }, ids) => {
          const rows = calcLimitCategoryBreakdown(txs, ids, txCategories);
          const total = calcLimitCategorySpent(txs, ids, txCategories);
          expect(rows.map((r) => r.categoryId)).toEqual(ids);
          for (const r of rows) expect(r.spent).toBeGreaterThanOrEqual(0);
          expect(minor(rows.reduce((s, r) => s + r.spent, 0))).toBe(
            minor(total),
          );
        },
      ),
    );
  });

  it("операція у двох категоріях набору рахується в ліміті один раз", () => {
    fc.assert(
      fc.property(scenarioArb, ({ txs, txCategories }) => {
        const all = calcLimitCategorySpent(
          txs,
          [...CATS, ...CATS],
          txCategories,
        );
        const separately = CATS.reduce(
          (s, c) => s + calcLimitCategorySpent(txs, c, txCategories),
          0,
        );
        expect(minor(all)).toBe(minor(separately));
      }),
    );
  });
});
