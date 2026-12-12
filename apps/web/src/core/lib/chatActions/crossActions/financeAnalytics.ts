/* eslint-disable sergeant-design/no-raw-storage-key --
   Chat-action executor (outside React): tx splits stay on LS; bank transactions
   now come from the Mono mirror reader (Dual-write teardown Phase 3). */
import { ls } from "../../hubChatUtils";
import {
  calcCategorySpent,
  getTxStatAmount,
} from "../../../../modules/finyk/utils";
import {
  INTERNAL_TRANSFER_ID,
  mergeExpenseCategoryDefinitions,
} from "../../../../modules/finyk/constants";
import { getCachedFinykSqliteState } from "../../../../modules/finyk/lib/sqliteReader";
import { getVisibleFinykMonoMirrorState } from "../../../../modules/finyk/lib/monoMirrorReader";
import type {
  CategoryBreakdownAction,
  DetectAnomaliesAction,
  SpendingTrendAction,
} from "../types";
import { filterStatTransactions } from "@sergeant/finyk-domain/domain/transactions";
import {
  collectRefundCredits,
  filterRefundCreditsByWindow,
} from "@sergeant/finyk-domain/lib/refundCredits";
import { netSpendWithRefunds } from "@sergeant/finyk-domain/lib/refundNetSpend";
import { formatDateNumeric } from "@shared/lib/time/formatDate";
import { formatNumberUk } from "@sergeant/shared";

export function spendingTrend(action: SpendingTrendAction): string {
  const { period_days } = (action as SpendingTrendAction).input || {};
  const days = Number(period_days) || 30;
  const now = Date.now();
  const currentStart = now - days * 86400000;
  const prevStart = currentStart - days * 86400000;
  const allTxs = getVisibleFinykMonoMirrorState().transactions as Array<{
    id: string;
    amount: number;
    time?: number;
    description?: string;
    mcc?: number;
  }>;
  const cached = getCachedFinykSqliteState();
  const hiddenTxIds = cached.hiddenTransactions;
  const trendSplits = ls<Record<string, unknown>>("finyk_tx_splits", {});
  const txs = filterStatTransactions(
    allTxs as never,
    cached.excludedStatTxIds,
  ).filter((t) => !hiddenTxIds.includes(t.id || "")) as typeof allTxs;
  const currentPeriod = txs.filter((t) => {
    const ts = (t.time || 0) * 1000;
    return ts >= currentStart && ts <= now;
  });
  const prevPeriod = txs.filter((t) => {
    const ts = (t.time || 0) * 1000;
    return ts >= prevStart && ts < currentStart;
  });
  const allCredits = collectRefundCredits({
    transactions: allTxs,
    txCategories: cached.txCategories,
    excludedStatTxIds: cached.excludedStatTxIds,
    hiddenTxIds,
  });
  // Витрати вікна = сирі мінус знятість повернень ЦЬОГО вікна по категоріях
  // (2026-11-29), а не повернення проти підсумку.
  const sumExpenses = (arr: typeof txs, start: number, end: number) =>
    netSpendWithRefunds({
      transactions: arr,
      txSplits: trendSplits,
      txCategories: cached.txCategories,
      customCategories: cached.customCategories,
      refundCredits: filterRefundCreditsByWindow(allCredits, start, end),
    }).netTotal;
  const sumIncome = (arr: typeof txs) =>
    arr.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount / 100, 0);
  const curExp = sumExpenses(currentPeriod, currentStart, now + 1);
  const prevExp = sumExpenses(prevPeriod, prevStart, currentStart);
  const curInc = sumIncome(currentPeriod);
  const change =
    prevExp > 0 ? Math.round(((curExp - prevExp) / prevExp) * 100) : 0;
  const avgPerDay = days > 0 ? Math.round(curExp / days) : 0;
  const parts: string[] = [
    `Тренд витрат за ${days} днів:`,
    `Витрати: ${formatNumberUk(Math.round(curExp))} грн (${formatNumberUk(avgPerDay)} грн/день)`,
    `Дохід: ${formatNumberUk(Math.round(curInc))} грн`,
    `Попередній період: ${formatNumberUk(Math.round(prevExp))} грн`,
    `Зміна: ${change >= 0 ? "+" : ""}${formatNumberUk(change)}%`,
    `Операцій: ${currentPeriod.length}`,
  ];
  return parts.join("\n");
}

export function categoryBreakdown(action: CategoryBreakdownAction): string {
  const { period_days } = (action as CategoryBreakdownAction).input || {};
  const days = Number(period_days) || 30;
  const cutoff = Date.now() - days * 86400000;
  const allTxsCat = getVisibleFinykMonoMirrorState().transactions as Array<{
    id: string;
    amount: number;
    time?: number;
    description?: string;
    mcc?: number;
  }>;
  const cached = getCachedFinykSqliteState();
  const hiddenTxIds = cached.hiddenTransactions;
  const customC = cached.customCategories;
  const catMap = cached.txCategories;
  const breakdownSplits = ls<Record<string, unknown>>("finyk_tx_splits", {});
  const expenses = filterStatTransactions(
    allTxsCat as never,
    cached.excludedStatTxIds,
  ).filter((t) => {
    if (hiddenTxIds.includes(t.id || "")) return false;
    const ts = (t.time || 0) * 1000;
    return t.amount < 0 && ts >= cutoff;
  }) as typeof allTxsCat;
  interface CatDef {
    id: string;
    label: string;
  }
  // Підтверджені повернення вікна зменшують свою категорію (2026-11-29).
  const credits = filterRefundCreditsByWindow(
    collectRefundCredits({
      transactions: allTxsCat,
      txCategories: catMap,
      excludedStatTxIds: cached.excludedStatTxIds,
      hiddenTxIds,
    }),
    cutoff,
  );
  const sorted = (mergeExpenseCategoryDefinitions(customC) as CatDef[])
    .filter((c) => c.id !== "income" && c.id !== INTERNAL_TRANSFER_ID)
    .map((c) => ({
      label: c.label,
      amount: calcCategorySpent(
        expenses,
        c.id,
        catMap,
        breakdownSplits,
        customC,
        credits,
      ),
    }))
    .filter((c) => c.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const total = sorted.reduce((s, c) => s + c.amount, 0);
  const parts: string[] = [
    `Витрати по категоріях за ${days} днів (${formatNumberUk(Math.round(total))} грн):`,
  ];
  for (const c of sorted.slice(0, 15)) {
    const pct = total > 0 ? Math.round((c.amount / total) * 100) : 0;
    parts.push(
      `  ${c.label}: ${formatNumberUk(Math.round(c.amount))} грн (${formatNumberUk(pct)}%)`,
    );
  }
  return parts.join("\n");
}

export function detectAnomalies(action: DetectAnomaliesAction): string {
  const { period_days, threshold_multiplier } =
    (action as DetectAnomaliesAction).input || {};
  const days = Number(period_days) || 30;
  const threshold = Number(threshold_multiplier) || 3;
  const cutoff = Date.now() - days * 86400000;
  const allTxsAnomaly = getVisibleFinykMonoMirrorState().transactions as Array<{
    id: string;
    amount: number;
    time?: number;
    description?: string;
    mcc?: number;
  }>;
  const cached = getCachedFinykSqliteState();
  const hiddenTxIds = cached.hiddenTransactions;
  const anomalySplits = ls<Record<string, unknown>>("finyk_tx_splits", {});
  const expenses = filterStatTransactions(
    allTxsAnomaly as never,
    cached.excludedStatTxIds,
  ).filter((t) => {
    if (hiddenTxIds.includes(t.id || "")) return false;
    const ts = (t.time || 0) * 1000;
    return t.amount < 0 && ts >= cutoff;
  }) as typeof allTxsAnomaly;
  if (expenses.length < 3) return "Недостатньо операцій для аналізу аномалій.";
  const amounts = expenses
    .map((t) => getTxStatAmount(t, anomalySplits))
    .filter((a) => a > 0);
  if (amounts.length < 3) return "Недостатньо операцій для аналізу аномалій.";
  const avg = amounts.reduce((a, b) => a + b, 0) / amounts.length;
  const anomalies = expenses
    .filter((t) => getTxStatAmount(t, anomalySplits) > avg * threshold)
    .sort(
      (a, b) =>
        getTxStatAmount(b, anomalySplits) - getTxStatAmount(a, anomalySplits),
    )
    .slice(0, 5);
  if (anomalies.length === 0) {
    return `За ${days} днів аномалій не виявлено (середня витрата: ${formatNumberUk(Math.round(avg))} грн, поріг: ${formatNumberUk(Math.round(avg * threshold))} грн).`;
  }
  const parts: string[] = [
    `Аномальні витрати за ${days} днів (середня: ${formatNumberUk(Math.round(avg))} грн, поріг ×${threshold}):`,
  ];
  for (const tx of anomalies) {
    const d = tx.time ? formatDateNumeric(new Date(tx.time * 1000)) : "?";
    parts.push(
      `  ${d}: ${formatNumberUk(Math.round(getTxStatAmount(tx, anomalySplits)))} грн: ${tx.description || "(без опису)"}`,
    );
  }
  return parts.join("\n");
}
