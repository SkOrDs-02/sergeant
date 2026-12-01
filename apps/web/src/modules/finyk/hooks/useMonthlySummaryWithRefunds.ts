/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Підсумок місяця з підтвердженими поверненнями (рішення власника
 * 2026-11-29): повернення знімає витрати СВОЄЇ категорії, тож хуку потрібні
 * ефективна мапа категорій і власні категорії. Окремий файл, бо `Budgets`
 * біля стелі `max-lines`.
 */
import { useMemo } from "react";
import { getMonthlySummary } from "@sergeant/finyk-domain/domain/selectors";
import type {
  SelectorOptions,
  Transaction,
} from "@sergeant/finyk-domain/domain/types";

interface SummaryArgs extends Pick<
  SelectorOptions,
  | "excludedTxIds"
  | "txSplits"
  | "txCategories"
  | "customCategories"
  | "refundCredits"
> {
  transactions: readonly Transaction[];
}

export function useMonthlySummaryWithRefunds({
  transactions,
  excludedTxIds,
  txSplits,
  txCategories,
  customCategories,
  refundCredits,
}: SummaryArgs) {
  return useMemo(
    () =>
      getMonthlySummary(transactions, {
        excludedTxIds,
        txSplits,
        txCategories,
        customCategories,
        refundCredits,
      }),
    [
      transactions,
      excludedTxIds,
      txSplits,
      txCategories,
      customCategories,
      refundCredits,
    ],
  );
}
