/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Пропозиції «Це повернення боргу «…»?» над «Операціями»: зіставлення і
 * привʼязка спільні з Активами (`useDebtPaymentSuggestions`,
 * `useDebtPayment`).
 */
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { useDebtPayment } from "../../hooks/useDebtPayment";
import {
  useDebtPaymentSuggestions,
  type DebtPaymentSuggestion,
} from "../../hooks/useDebtPaymentSuggestions";
import type { TransactionsStorageSlice } from "./transactionsPageTypes";

const NO_RECEIVABLES: never[] = [];

export function useTransactionDebtSuggestions({
  storage,
  pool,
  visibleTx,
  skipTxIds,
  showBalance,
}: {
  storage: TransactionsStorageSlice;
  pool: readonly Transaction[];
  visibleTx: readonly Transaction[];
  skipTxIds: ReadonlySet<string>;
  showBalance: boolean;
}) {
  const { dismissDebtPaymentSuggestion: dismiss, storageReady = true } =
    storage;
  const { suggestions } = useDebtPaymentSuggestions({
    kinds: "all",
    manualDebts: storage.manualDebts,
    receivables: storage.receivables ?? NO_RECEIVABLES,
    pool,
    visibleTx,
    excludedTxIds: storage.excludedTxIds,
    skipTxIds,
    enabled: storageReady && Boolean(dismiss),
  });
  const { link } = useDebtPayment({
    setLinkedTxRole: storage.setLinkedTxRole,
    showBalance,
  });
  return {
    suggestions,
    showBalance,
    onAccept: (s: DebtPaymentSuggestion) => link(s.kind, s.item, s.tx),
    onReject: (s: DebtPaymentSuggestion) =>
      dismiss?.(s.item.id, s.tx.id, s.kind),
  };
}
