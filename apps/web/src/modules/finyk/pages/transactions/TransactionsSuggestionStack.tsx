/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Стос карток над списком «Операцій»: «схоже на переказ», «схоже на
 * повернення», платежі за боргами, внески в рахунки-активи і чипи збережених фільтрів. Винесено
 * з `Transactions.tsx` (Hard Rule #18): сторінка лишається оболонкою, а тут
 * лише показ і тости відповідей.
 */
import type { useToast } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import type { useRefundSuggestions } from "../../hooks/useRefundSuggestions";
import { DebtPaymentSuggestions } from "../../components/DebtPaymentSuggestions";
import { AssetLinkSuggestions } from "./AssetLinkSuggestions";
import type { AssetLinkSuggestion } from "./useAssetLinks";
import { ReceiptBankMatchCard } from "./ReceiptBankMatchCard";
import type { useReceiptBankMatches } from "./useReceiptBankMatches";
import { RefundSuggestionList } from "./RefundSuggestionList";
import { SavedFiltersBar, type SavedFiltersBarProps } from "./SavedFiltersBar";
import type { TxAccount } from "./Transactions";
import { TransferSuggestions } from "./TransferSuggestionList";
import type { useAssetLinks } from "./useAssetLinks";
import type { useTransactionDebtSuggestions } from "./useTransactionDebtSuggestions";
import type { useTransferSuggestions } from "./useTransferSuggestions";

export interface TransactionsSuggestionStackProps {
  accounts: ReadonlyArray<TxAccount> | undefined;
  showBalance: boolean;
  toast: ReturnType<typeof useToast>;
  receiptBank: ReturnType<typeof useReceiptBankMatches> | undefined;
  transfers: ReturnType<typeof useTransferSuggestions>;
  refunds: ReturnType<typeof useRefundSuggestions>;
  debtPayments: ReturnType<typeof useTransactionDebtSuggestions>;
  assetLinks: ReturnType<typeof useAssetLinks>;
  /** Відкрити операцію з картки «Схоже на відкладення». */
  onOpenAssetLinkTransaction?: (s: AssetLinkSuggestion) => void;
  savedFilters: SavedFiltersBarProps;
}

export function TransactionsSuggestionStack({
  accounts,
  showBalance,
  toast,
  receiptBank,
  transfers,
  refunds,
  debtPayments,
  assetLinks,
  onOpenAssetLinkTransaction,
  savedFilters,
}: TransactionsSuggestionStackProps) {
  return (
    <>
      {receiptBank?.visible.map((match) => (
        <ReceiptBankMatchCard
          key={match.expenseId}
          match={match}
          api={receiptBank}
          showBalance={showBalance}
        />
      ))}
      <TransferSuggestions
        suggestions={transfers.suggestions}
        accounts={accounts}
        showBalance={showBalance}
        onConfirm={(suggestion) => {
          transfers.confirm(suggestion);
          toast.success(messages.finyk.transferSuggestion.confirmed);
        }}
        onReject={transfers.reject}
        onSnooze={transfers.snooze}
        onConfirmAll={() => {
          transfers.confirmAll();
          toast.success(messages.finyk.transferSuggestion.confirmedAll);
        }}
        onSnoozeAll={transfers.snoozeAll}
      />
      <DebtPaymentSuggestions {...debtPayments} />
      <RefundSuggestionList
        suggestions={refunds.suggestions}
        showBalance={showBalance}
        onConfirm={(suggestion) => {
          refunds.confirm(suggestion);
          toast.success(finykOpsMessages.refund.confirmed);
        }}
        onReject={refunds.reject}
      />
      <AssetLinkSuggestions
        {...assetLinks}
        {...(onOpenAssetLinkTransaction
          ? { onOpenTransaction: onOpenAssetLinkTransaction }
          : {})}
      />
      <SavedFiltersBar {...savedFilters} />
    </>
  );
}
