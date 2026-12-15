import { describe, expect, it } from "vitest";

import {
  computeCashBalanceMinor,
  createCashOnHand,
} from "../domain/cashOnHand";
import {
  findCancellationPairs,
  suggestRefundLinks,
} from "../domain/refundMatching";
import {
  computeCategorySpendIndex,
  getMonthlySummary,
} from "../domain/selectors";
import { dailySpendSeries } from "./dailySpendSeries";
import { detectRecurring } from "./recurringDetect";
import { calcFinykPeriodAggregate, calcFinykSpendingTotal } from "./spending";

const NOW = Date.UTC(2026, 11, 10, 12);
const MERCHANTS = [
  "Сільпо",
  "Uklon",
  "Netflix",
  "АТБ",
  "WOG",
  "Rozetka",
  "Bolt Food",
  "Аптека Доброго Дня",
  "Скасування. Uklon",
  "Повернення коштів Rozetka",
] as const;
const MCCS = [
  5411, 4121, 4899, 5411, 5541, 5732, 5814, 5912, 4121, 5732,
] as const;

interface SynthTx {
  id: string;
  amount: number;
  time: number;
  description: string;
  mcc: number;
  accountId: string;
}

/**
 * Історія частого користувача: операція кожні 10 хвилин, десять мерчантів,
 * кожна десята це скасування або повернення того самого мерчанта. Саме тут
 * кошики одного мерчанта великі, і перебір кошика на кожне надходження
 * виходить квадратичним.
 */
function history(n: number, stepSeconds = 600): SynthTx[] {
  const out: SynthTx[] = [];
  for (let i = 0; i < n; i++) {
    const description = MERCHANTS[i % MERCHANTS.length] as string;
    const positive = /^(Скас|Повер)/u.test(description) || i % 37 === 0;
    out.push({
      id: `t${i}`,
      amount: positive ? 18_900 : -(1_000 + ((i * 7_919) % 200_000)),
      time: Math.floor(NOW / 1000) - i * stepSeconds,
      description,
      mcc: MCCS[i % MCCS.length] as number,
      accountId: i % 3 ? "black" : "white",
    });
  }
  return out;
}

function timeIt(fn: () => unknown): number {
  fn();
  const started = performance.now();
  fn();
  return performance.now() - started;
}

/**
 * Відношення часу на 4n до часу на n. Лінійний алгоритм дає ~4, n log n
 * трохи більше; квадратичний 16. Межа 10 і підлога 50 мс лишають запас на шум і GC, абсолютна
 * стеля ловить повільну константу.
 */
function expectNearLinear(
  fn: (txs: SynthTx[]) => unknown,
  n: number,
  ceilingMs: number,
  stepSeconds?: number,
): void {
  const small = history(n, stepSeconds);
  const large = history(n * 4, stepSeconds);
  const tSmall = timeIt(() => fn(small));
  const tLarge = timeIt(() => fn(large));
  expect(tLarge).toBeLessThan(Math.max(tSmall, 50) * 10);
  expect(tLarge).toBeLessThan(ceilingMs);
}

type Tx = Parameters<typeof getMonthlySummary>[0];

describe("агрегатори на великій історії: без надлінійного росту", () => {
  it.each([
    ["calcFinykSpendingTotal", (t: SynthTx[]) => calcFinykSpendingTotal(t)],
    [
      "calcFinykPeriodAggregate",
      (t: SynthTx[]) =>
        calcFinykPeriodAggregate(t, {
          start: 0,
          categoryKey: (tx) => String(tx.mcc),
        }),
    ],
    [
      "getMonthlySummary",
      (t: SynthTx[]) => getMonthlySummary(t as unknown as Tx),
    ],
    [
      "detectRecurring",
      (t: SynthTx[]) => detectRecurring(t, { nowSec: NOW / 1000 }),
    ],
    ["findCancellationPairs", (t: SynthTx[]) => findCancellationPairs(t)],
    [
      "computeCashBalanceMinor",
      (t: SynthTx[]) =>
        computeCashBalanceMinor({ cash: createCashOnHand(0, 0), bankTxs: t }),
    ],
  ] as const)(
    "%s: 50 000 проти 200 000",
    (_name, fn) => {
      expectNearLinear(fn, 50_000, 5_000);
    },
    60_000,
  );

  // Резолв категорії і київський день рахуються на кожну операцію й мають
  // помітну константу, тож тут менші n і щедріша стеля.
  it("computeCategorySpendIndex: 10 000 проти 40 000", () => {
    expectNearLinear(
      (t) => computeCategorySpendIndex(t as unknown as Tx),
      10_000,
      8_000,
    );
  }, 60_000);

  // Операція раз на 6 годин: історія на роки, а вікно повернення 60 днів,
  // тож кандидатів у вікні мало, а кошик мерчанта великий.
  it("suggestRefundLinks: 12 500 проти 50 000 за кілька років", () => {
    expectNearLinear((t) => suggestRefundLinks(t), 12_500, 5_000, 21_600);
  }, 60_000);

  it("dailySpendSeries: 1 000 проти 4 000", () => {
    expectNearLinear(
      (t) => dailySpendSeries(t, { year: 2026, month: 12, daysInMonth: 31 }),
      1_000,
      8_000,
    );
  }, 60_000);
});

describe("агрегатори на великій історії: гроші сходяться", () => {
  it("200 000 операцій: підсумок, зведення місяця і період збігаються до копійки", () => {
    const txs = history(200_000);
    const expectedMinor = txs.reduce(
      (s, t) => (t.amount < 0 ? s - t.amount : s),
      0,
    );
    const total = calcFinykSpendingTotal(txs);
    const summary = getMonthlySummary(txs as unknown as Tx);
    const period = calcFinykPeriodAggregate(txs, { start: 0 });
    expect(Number.isSafeInteger(expectedMinor)).toBe(true);
    expect(Math.round(total * 100)).toBe(expectedMinor);
    expect(summary.spentMinor).toBe(expectedMinor);
    expect(period.totalSpent).toBe(Math.round(expectedMinor / 100));
    expect(period.txCount).toBe(txs.length);
  }, 60_000);
});
