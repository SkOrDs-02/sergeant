import { notifyFinykRoutineCalendarSync } from "../hubRoutineSync";
import { type FinykBackup } from "../lib/finykBackup";
import { sanitizeMerchantRules } from "@sergeant/finyk-domain/lib/merchantRules";
import { sanitizeCashOnHand } from "@sergeant/finyk-domain/domain/cashOnHand";
import type {
  Subscription,
  Budget,
  ManualAsset,
  CustomCategory,
  TxCategoriesMap,
  MonoDebtLinkedMap,
  MonthlyPlan,
  NetworthEntry,
  Debt,
  Receivable,
  TxSplitsMap,
  TxNotesMap,
} from "./useStorage.types";
import type { FinykStorageSlots } from "./useFinykStorageSlots";

/**
 * Backup helper: застосування розпарсеного бекапу до слотів. Окремий шар
 * поверх `slots`, бо метод зачіпає великий під-сет setter-ів одразу.
 * Експорт/імпорт файлу з хука прибрано: їх ніхто не викликав.
 */
export function useFinykBackupSync(slots: FinykStorageSlots) {
  const {
    setBudgets,
    setSubscriptions,
    setManualAssets,
    setManualDebts,
    setReceivables,
    setHiddenAccounts,
    setHiddenTxIds,
    setExcludedStatTxIds,
    setMonthlyPlan,
    setTxCategories,
    setTxSplits,
    setTxNotes,
    setTxTags,
    setMonoDebtLinkedTxIds,
    setNetworthHistory,
    setCustomCategories,
    setDismissedRecurring,
    setMerchantRules,
    setCashOnHand,
  } = slots;

  const applyData = (data: FinykBackup) => {
    if (data.budgets) setBudgets(data.budgets as Budget[]);
    if (data.subscriptions)
      setSubscriptions(data.subscriptions as Subscription[]);
    if (data.manualAssets) setManualAssets(data.manualAssets as ManualAsset[]);
    if (data.manualDebts) setManualDebts(data.manualDebts as Debt[]);
    if (data.receivables) setReceivables(data.receivables as Receivable[]);
    if (data.hiddenAccounts) setHiddenAccounts(data.hiddenAccounts as string[]);
    if (data.hiddenTxIds) setHiddenTxIds(data.hiddenTxIds as string[]);
    if (data.excludedStatTxIds)
      setExcludedStatTxIds(data.excludedStatTxIds as string[]);
    if (data.monthlyPlan) setMonthlyPlan(data.monthlyPlan as MonthlyPlan);
    if (data.txCategories)
      setTxCategories(data.txCategories as TxCategoriesMap);
    if (data.txSplits) setTxSplits(data.txSplits as TxSplitsMap);
    if (data.txNotes) setTxNotes(data.txNotes as TxNotesMap);
    if (data.txTags) setTxTags(data.txTags);
    if (data.monoDebtLinkedTxIds)
      setMonoDebtLinkedTxIds(data.monoDebtLinkedTxIds as MonoDebtLinkedMap);
    if (data.networthHistory)
      setNetworthHistory(data.networthHistory as NetworthEntry[]);
    if (data.customCategories)
      setCustomCategories(data.customCategories as CustomCategory[]);
    if (data.dismissedRecurring)
      setDismissedRecurring(data.dismissedRecurring as string[]);
    if (data.merchantRules)
      setMerchantRules(sanitizeMerchantRules(data.merchantRules));
    if (data.cashOnHand) setCashOnHand(sanitizeCashOnHand(data.cashOnHand));
    notifyFinykRoutineCalendarSync();
  };

  return {
    applyData,
  };
}
