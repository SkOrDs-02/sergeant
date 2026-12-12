import { calcFinykPeriodAggregate } from "./spending.js";
import type { RefundCredit } from "./refundNet.js";
import {
  getTxStatAmount,
  txTimeMs,
  type SpendingTxLike,
  type TxCategoriesLike,
  type TxSplitsLike,
} from "./transactions.js";

interface QuickStatsTx extends SpendingTxLike {
  time?: number;
}

export interface FinykQuickStatsInput {
  transactions: QuickStatsTx[] | null | undefined;
  excludedTxIds?: Set<string> | string[];
  txSplits?: TxSplitsLike;
  /** Ефективна мапа категорій і власні категорії: потрібні, щоб кредит знайшов свою категорію. */
  txCategories?: TxCategoriesLike | undefined;
  customCategories?: readonly unknown[] | undefined;
  /** Planned monthly expense in UAH (`monthlyPlan.expense`). `0`/absent → no `budgetLeft`. */
  planExpense?: number;
  /** Підтверджені повернення: зменшують витрати дня/місяця повернення. */
  refundCredits?: readonly RefundCredit[] | undefined;
  /** Epoch ms — start of "today" in Kyiv local time (inclusive). */
  todayStartMs: number;
  /** Epoch ms — start of the next Kyiv day (exclusive upper bound for both windows). */
  todayEndMs: number;
  /** Epoch ms — start of the current month in Kyiv local time (inclusive). */
  monthStartMs: number;
}

export interface FinykQuickStats {
  /** Rounded UAH spent today (Kyiv day). */
  todaySpent: number;
  /** Rounded UAH left of the monthly expense plan, or `null` when no plan is set. */
  budgetLeft: number | null;
  /**
   * Today's spends for the hub's cumulative day line: `[minutes since the
   * Kyiv day start, UAH]`, in time order. Same exclusion and split rules
   * as `todaySpent`, so the line ends exactly at it.
   * Повернення сьогодні додають від'ємні кроки (накопичене не нижче нуля).
   */
  todayPoints: Array<[number, number]>;
}

function todaySpendPoints(
  transactions: QuickStatsTx[] | null | undefined,
  excludedTxIds: Set<string> | string[],
  txSplits: TxSplitsLike,
  start: number,
  end: number,
  refundCredits: readonly RefundCredit[] | undefined,
  todaySpent: number,
): Array<[number, number]> {
  const excluded = new Set(excludedTxIds);
  const raw: Array<[number, number]> = [];
  for (const tx of transactions ?? []) {
    if (!tx || excluded.has(tx.id) || (tx.amount ?? 0) >= 0) continue;
    const ms = txTimeMs(tx.time);
    if (!Number.isFinite(ms) || ms < start || ms >= end) continue;
    const amt = getTxStatAmount(tx, txSplits);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    raw.push([Math.floor((ms - start) / 60_000), amt]);
  }
  raw.sort((a, b) => a[0] - b[0]);
  // Накопичуємо точні значення і округлюємо накопичений підсумок, а не
  // кожну витрату: інакше три по 10,40 дають 30 при `todaySpent` 31.
  // Крок точки = різниця округлених підсумків, тож їх сума рівно
  // `round(Σ)`, як і в `todaySpent`.
  const points: Array<[number, number]> = [];
  let exact = 0;
  let prevRounded = 0;
  for (const [minute, amt] of raw) {
    exact += amt;
    const rounded = Math.round(exact);
    points.push([minute, rounded - prevRounded]);
    prevRounded = rounded;
  }
  // Повернення сьогодні: від'ємні кроки на хвилину повернення, щоб лінія
  // закінчувалась на `todaySpent`. Знімаємо рівно різницю «усього − нетто»
  // (так само, як її застосував агрегат), не більше за накопичене на цей
  // момент: накопичене значення не стає від'ємним. Залишок (повернення
  // раніше за витрату) лягає на останню точку.
  let remaining = prevRounded - todaySpent;
  if (remaining > 0 && refundCredits?.length) {
    const credits = refundCredits
      .filter((c) => c.timeMs >= start && c.timeMs < end)
      .map((c) => ({
        minute: Math.floor((c.timeMs - start) / 60_000),
        amount: Math.round(c.amountMinor / 100),
      }))
      .sort((a, b) => a.minute - b.minute);
    const steps: Array<[number, number]> = [...points];
    for (const credit of credits) {
      if (remaining <= 0) break;
      const spentBefore = steps
        .filter(([m]) => m <= credit.minute)
        .reduce((sum, [, a]) => sum + a, 0);
      const take = Math.min(credit.amount, remaining, spentBefore);
      if (take <= 0) continue;
      steps.push([credit.minute, -take]);
      remaining -= take;
    }
    if (remaining > 0 && steps.length > 0) {
      const lastMinute = Math.max(...steps.map(([m]) => m));
      steps.push([lastMinute, -remaining]);
    }
    return steps.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  }
  return points;
}

/**
 * Recompute the Hub finyk quick-stats snapshot (`todaySpent` / `budgetLeft`)
 * from the merged transaction stream. Reuses `calcFinykPeriodAggregate` so the
 * exclusion / split / sign rules match Overview 1:1 — the caller only supplies
 * the Kyiv-anchored day/month window boundaries (the domain time invariant).
 */
export function computeFinykQuickStats({
  transactions,
  excludedTxIds = [],
  txSplits = {},
  txCategories,
  customCategories,
  planExpense = 0,
  refundCredits,
  todayStartMs,
  todayEndMs,
  monthStartMs,
}: FinykQuickStatsInput): FinykQuickStats {
  const todaySpent = calcFinykPeriodAggregate(transactions, {
    start: todayStartMs,
    end: todayEndMs,
    excludedTxIds,
    txSplits,
    txCategories,
    customCategories,
    refundCredits,
  }).totalSpent;

  const budgetLeft =
    planExpense > 0
      ? Math.round(
          planExpense -
            calcFinykPeriodAggregate(transactions, {
              start: monthStartMs,
              end: todayEndMs,
              excludedTxIds,
              txSplits,
              txCategories,
              customCategories,
              refundCredits,
            }).totalSpent,
        )
      : null;

  const todayPoints = todaySpendPoints(
    transactions,
    excludedTxIds,
    txSplits,
    todayStartMs,
    todayEndMs,
    refundCredits,
    todaySpent,
  );

  return { todaySpent, budgetLeft, todayPoints };
}
