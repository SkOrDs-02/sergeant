/**
 * Status: Active
 *
 * Уся історія Фініка для експорту в «Дані та приватність»: банк із дзеркала
 * плюс ручні записи, без прихованих, з тією ж категорією, що в Операціях.
 */
import { useCallback, useMemo } from "react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { withMerchantRuleOverrides } from "@sergeant/finyk-domain/lib/merchantRuleOverrides";
import { buildMerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import { arrayToCSV } from "@shared/lib/ui/export";
import {
  getExpenseCategoryForTransaction,
  getIncomeCategoryForTransaction,
} from "../utils";
import { useMerchantModelDecisions } from "../lib/merchantCategoryDecisions";
import {
  COLUMNS,
  collectAllHistory,
  toCsvRows,
} from "../pages/transactions/exportTransactionsCsv";
import { useFinykStorageSlots } from "./useFinykStorageSlots";
import { useFinykMirrorTransactions } from "./useFinykStatTransactions";

export function useFinykHistoryTable() {
  const mirror = useFinykMirrorTransactions();
  const {
    manualExpenses,
    hiddenTxIds,
    txCategories,
    merchantRules,
    customCategories,
  } = useFinykStorageSlots();
  const modelDecisions = useMerchantModelDecisions();
  const transactions = useMemo(
    () => collectAllHistory(mirror, manualExpenses, hiddenTxIds),
    [mirror, manualExpenses, hiddenTxIds],
  );
  const toCsv = useCallback(
    (txs: readonly Transaction[]): string | null => {
      if (txs.length === 0) return null;
      const effective = withMerchantRuleOverrides(
        txs,
        txCategories,
        buildMerchantRuleIndex(merchantRules),
        customCategories,
        modelDecisions,
      );
      return arrayToCSV(
        toCsvRows(txs, (tx) =>
          tx.amount > 0
            ? getIncomeCategoryForTransaction(tx, effective[tx.id])
            : getExpenseCategoryForTransaction(
                tx,
                effective[tx.id],
                customCategories,
              ),
        ),
        COLUMNS,
      );
    },
    [txCategories, merchantRules, customCategories, modelDecisions],
  );
  return { transactions, toCsv };
}
