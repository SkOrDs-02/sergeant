/**
 * Last validated: 2026-09-25
 * Status: Active
 */
import { useEffect, useMemo } from "react";
import { filterByAccountKey } from "@sergeant/finyk-domain/domain/accountBreakdown";
import {
  filterByTagKey,
  type TxTagsMap,
} from "@sergeant/finyk-domain/domain/tags";
import { getRecordedDays } from "@sergeant/finyk-domain/domain/budget";
import { withManualExpenses } from "@sergeant/finyk-domain/domain/transactions";
import {
  buildMonthlyTrend,
  getAverageMonthlySpendMinor,
  TREND_MONTHS,
  type MonthlyTrendPoint,
} from "@sergeant/finyk-domain/domain/trends";
import type { ManualExpense } from "@sergeant/finyk-domain/domain/personalization";
import { withMerchantRuleOverrides } from "@sergeant/finyk-domain/lib/merchantRuleOverrides";
import { useMerchantModelDecisions } from "../lib/merchantCategoryDecisions";
import { collectRefundCredits } from "@sergeant/finyk-domain/lib/refundCredits";
import type { MerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import type {
  Category,
  Transaction,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import { getKyivDateParts, getKyivDayKey } from "@shared/lib/time/kyivTime";
import { kyivMonthRangeIso } from "../lib/monthWindow";
import { useMonoHistoryEpoch } from "../lib/monoHistoryEpoch";
import { useFinykMirrorTransactions } from "./useFinykStatTransactions";

export interface MonthlyTrendStorage {
  txTags?: TxTagsMap | undefined;
  excludedTxIds: Set<string> | Iterable<string>;
  txSplits: TxSplitsMap;
  manualExpenses?: ManualExpense[] | undefined;
  txCategories?: Record<string, string | undefined> | undefined;
  /** Правила «Завжди так для цього магазину»: тренд категорії бачить їх так само, як список. */
  merchantRules?: MerchantRuleIndex | undefined;
  customCategories?: Category[] | undefined;
  /** Для підтверджених повернень (кредит категорії в місяці повернення). */
  excludedStatTxIds?: readonly string[] | undefined;
  hiddenTxIds?: readonly string[] | undefined;
}

export interface MonthlyTrend {
  points: MonthlyTrendPoint[];
  /** Середнє за завершені місяці з записами, копійки (Р14). */
  averageMinor: number | null;
  /** Середнє на день за дні поточного місяця, що мають записи, копійки (Р14). */
  perDayMinor: number | null;
}

/** Завантажує банківський діапазон у дзеркало (`useMonobankWebhook.fetchRange`). */
export type FetchBankRange = (from: string, to: string) => Promise<unknown>;

/** Завершені місяці вікна тренду: від 11 місяців тому до кінця минулого. */
function trendHistoryRange(): { from: string; to: string } {
  const { year, month } = getKyivDateParts();
  const idx = year * 12 + (month - 1);
  const at = (i: number) => kyivMonthRangeIso(Math.floor(i / 12), (i % 12) + 1);
  return {
    from: at(idx - (TREND_MONTHS - 1)).from,
    to: at(idx - 1).to,
  };
}

/**
 * Тренд витрат за 12 місяців (Р11) або однієї категорії (Р13).
 *
 * Джерело не місячний fetch Аналітики, а SQLite-дзеркало банку плюс ручні
 * витрати. Дзеркало наповнюється помісячно (поточний місяць і відкриті
 * стрілками), тож хук сам дотягує завершені місяці вікна одним запитом:
 * без цього людина з роками історії бачила б «Ведеш з серпня».
 */
export function useMonthlyTrend(
  storage: MonthlyTrendStorage,
  categoryId: string | null = null,
  fetchRange?: FetchBankRange,
  {
    accountKey = null,
    tagKey = null,
  }: { accountKey?: string | null; tagKey?: string | null } = {},
): MonthlyTrend {
  const bank: readonly Transaction[] = useFinykMirrorTransactions();
  const modelDecisions = useMerchantModelDecisions();
  // Денний ключ у залежностях: вкладка, відкрита через північ, отримує
  // новий день і місяць на першому ж рендері, а не лише зі зміною даних.
  const dayKey = getKyivDayKey();

  // Епоха бекфілу історії: після його завершення діапазон тягнемо знову.
  const historyEpoch = useMonoHistoryEpoch();

  useEffect(() => {
    if (!fetchRange) return;
    void historyEpoch;
    const { from, to } = trendHistoryRange();
    // Без банку або без мережі тренд лишається з тим, що вже є в дзеркалі;
    // помилку тут нема кому показати, а картка чесно каже, звідки веде.
    fetchRange(from, to).catch(() => {});
  }, [fetchRange, historyEpoch]);

  const {
    excludedTxIds,
    txSplits,
    txTags,
    manualExpenses,
    txCategories,
    merchantRules,
    customCategories,
    excludedStatTxIds,
    hiddenTxIds,
  } = storage;
  return useMemo(() => {
    void dayKey;
    const all = filterByTagKey(
      filterByAccountKey(withManualExpenses(bank, manualExpenses), accountKey),
      txTags ?? {},
      tagKey,
    );
    // Повернення збираємо з усієї історії (самі вони виключені зі статистики).
    const refundCredits = collectRefundCredits({
      transactions: all,
      txCategories: txCategories ?? {},
      excludedStatTxIds,
      hiddenTxIds,
    });
    const points = buildMonthlyTrend(all, {
      refundCredits,
      excludedTxIds,
      txSplits,
      txCategories: withMerchantRuleOverrides(
        all,
        txCategories ?? {},
        merchantRules,
        customCategories ?? [],
        modelDecisions,
      ),
      customCategories: customCategories ?? [],
      categoryId,
    });
    const current = points.at(-1);
    const recordedDays = getRecordedDays(all);
    return {
      points,
      averageMinor: getAverageMonthlySpendMinor(points),
      perDayMinor:
        current?.isCurrent && current.spentMinor > 0 && recordedDays > 0
          ? current.spentMinor / recordedDays
          : null,
    };
  }, [
    dayKey,
    bank,
    accountKey,
    tagKey,
    txTags,
    manualExpenses,
    excludedTxIds,
    txSplits,
    txCategories,
    merchantRules,
    customCategories,
    excludedStatTxIds,
    hiddenTxIds,
    categoryId,
    modelDecisions,
  ]);
}
