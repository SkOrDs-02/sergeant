/**
 * Last validated: 2026-09-24
 * Status: Active
 *
 * Detection hook for the «ліміт перевищено» hub insight.
 *
 * Reads the same `calcLimitUsages` result as the Planning limit card and the
 * `budget_over_*` recommendation (`buildFinanceContext`), so a card saying
 * «використано 162% ліміту» can never sit next to «перевищень немає»
 * (Р5, spec finyk-analytics-v2). Fires from `overLimit` (≥100 %), the same
 * threshold the card uses; the former 110 % margin let Planning say
 * «Перевищено» while the hub stayed silent. When several limits are over,
 * the highest ratio wins.
 *
 * AI-DANGER: callers pass the full transaction history (the sibling insight
 * hooks need several months for their MoM / recurring detection). The period
 * window is applied per limit inside `calcLimitUsages` (`getLimitPeriodRange`),
 * which is what stopped «використано 521% ліміту» on the second day of a month
 * (founder report 2026-07-31). Do not pre-clamp here: week and one-time
 * limits carry their own window.
 */

import { useMemo } from "react";
import type { RefundCredit } from "@sergeant/finyk-domain/lib/refundCredits";
import {
  calcLimitUsages,
  getCurrentMonthContext,
  formatBudgetAmount,
  formatLimitBudgetLabel,
  formatLimitUsedLabel,
  type LimitUsageEntry,
} from "@sergeant/finyk-domain/domain/budget";
import {
  finykLimitPeriodKey,
  finykLimitRoute,
} from "@sergeant/finyk-domain/domain/limitPush";
import { resolveExpenseCategoryMeta } from "@sergeant/finyk-domain/domain/categories";
import type { Insight } from "@shared/lib/insights/types";
import type {
  Transaction,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import type { Budget } from "@sergeant/finyk-domain/domain/types";
import {
  kyivDayStartMs,
  kyivMondayStartMs,
  pluralDays,
  toKyivISODate,
} from "@sergeant/shared";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";

const DAY_MS = 86_400_000;

/**
 * Скільки днів лишилось до кінця періоду САМОГО ліміту (після сьогодні, як і
 * `daysLeft` місяця). `null` — у разового ліміту кінця немає, рядок про дні
 * не показуємо. Раніше всі періоди рахували дні до кінця місяця: тижневий
 * ліміт, перевищений у вівторок, казав «Залишилось 27 днів» замість 5.
 */
export function daysLeftInLimitPeriod(
  period: "month" | "week" | "one_time" | undefined,
  now: Date,
): number | null {
  if (period === "one_time") return null;
  if (period === "week") {
    const sinceMonday = Math.round(
      (kyivDayStartMs(toKyivISODate(now)) - kyivMondayStartMs(now)) / DAY_MS,
    );
    return Math.max(0, 6 - sinceMonday);
  }
  return getCurrentMonthContext(now).daysLeft;
}

interface UseBudgetOverrunInsightArgs {
  budgets: readonly Budget[];
  transactions: readonly Transaction[];
  txCategories: Record<string, string | undefined>;
  txSplits: TxSplitsMap;
  /** Підтверджені повернення: ліміт рахується так само, як на сторінці Планування. */
  refundCredits?: readonly RefundCredit[] | undefined;
  customCategories?:
    readonly { id: string; label?: string | undefined }[] | undefined;
}

export function useBudgetOverrunInsight({
  budgets,
  transactions,
  txCategories,
  txSplits,
  refundCredits,
  customCategories = [],
}: UseBudgetOverrunInsightArgs): Insight | null {
  // Дні до кінця періоду залежать від дня: без денного ключа в залежностях
  // вкладка, відкрита через північ, показувала б учорашнє «залишилось N днів»
  // (так само, як у `useBudgetPaceInsight`).
  const dayKey = getKyivDayKey();
  return useMemo(() => {
    void dayKey;
    if (!budgets.length || !transactions.length) return null;

    let worst: LimitUsageEntry | null = null;
    for (const usage of calcLimitUsages(budgets, transactions, {
      txCategories,
      txSplits,
      customCategories,
      refundCredits,
    })) {
      if (!usage.overLimit) continue;
      if (!worst || usage.pctRaw > worst.pctRaw) worst = usage;
    }

    if (!worst) return null;

    const { budget, spent, limit, pctRaw } = worst;
    // Same base as the Overview budget plashka (`BudgetAlertsList`): percent
    // of the limit used, not percent above it. The two surfaces render side by
    // side, so a shared base is what keeps them from reading as a data bug.
    const overage =
      Math.round(worst.exceededBy * 100) > 0
        ? `Перевищено на ${formatBudgetAmount(worst.exceededBy)}`
        : "Ліміт вичерпано";
    // eslint-disable-next-line no-restricted-syntax -- wall-clock instant, passed straight into Kyiv-anchored period helpers
    const now = new Date();
    const daysLeft = daysLeftInLimitPeriod(budget.period, now);
    const period = finykLimitPeriodKey(budget, now.getTime());
    const catLabel =
      formatLimitBudgetLabel(
        budget,
        (id) => resolveExpenseCategoryMeta(id, customCategories)?.label,
      ) || budget.categoryId;

    return {
      id: `finyk-budget-overrun-${budget.categoryId}`,
      module: "finyk",
      title: `${catLabel}: ${formatLimitUsedLabel(pctRaw)}`,
      subtitle: `${overage}.${
        daysLeft === null
          ? ""
          : daysLeft === 0
            ? " Сьогодні останній день періоду."
            : ` Залишилось ${daysLeft} ${pluralDays(daysLeft)}.`
      }`,
      askAiPrompt: `За лімітом «${catLabel}» витрачено ${formatBudgetAmount(spent)} із ${formatBudgetAmount(limit)}. ${overage}. Це разовий сплеск чи тренд?`,
      action: {
        type: "navigate",
        path: `/finyk/${finykLimitRoute(budget.id, period)}`,
      },
      // Hub-only (Фаза 3, finyk-observations spec PR-1): BudgetAlertsList
      // already shows every overrun category on the Finyk Overview itself,
      // so this card duplicated the worst one there. It stays on the Hub,
      // where it's the only budget signal.
      showOn: "hub",
    };
  }, [
    budgets,
    transactions,
    txCategories,
    txSplits,
    customCategories,
    refundCredits,
    dayKey,
  ]);
}
