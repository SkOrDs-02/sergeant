import { useMemo } from "react";
import { aggregateSpendingByAccount } from "@sergeant/finyk-domain/domain/accountBreakdown";
import type { RefundCredit } from "@sergeant/finyk-domain/lib/refundCredits";
import type { TxCategoriesLike } from "@sergeant/finyk-domain/lib/transactions";
import type {
  Transaction,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { accountLabel, type LabelledAccount } from "../../lib/accountLabel";
import { AnalyticsSection } from "./AnalyticsSection";
import { CategoryBars } from "./CategoryBars";

const t = messages.finyk.cashOnHand;

export type AccountBarsAccount = LabelledAccount;

/**
 * «За рахунками» (Р4): мова H через `CategoryBars`, той самий рядок і
 * привид минулого періоду. Тап по рахунку фільтрує всю Аналітику, повторний
 * тап або «Усі рахунки» знімає фільтр.
 */
export function AccountBars({
  transactions,
  previousTransactions,
  excludedTxIds,
  txSplits,
  txCategories,
  customCategories,
  refundCredits,
  previousRefundCredits,
  accounts,
  selected,
  onSelect,
  showBalance,
  title,
}: {
  title: string;
  transactions: readonly Transaction[];
  previousTransactions: readonly Transaction[] | null;
  excludedTxIds: Set<string> | Iterable<string>;
  txSplits: TxSplitsMap;
  txCategories?: TxCategoriesLike | undefined;
  customCategories?: readonly unknown[] | undefined;
  refundCredits?: readonly RefundCredit[] | undefined;
  previousRefundCredits?: readonly RefundCredit[] | undefined;
  accounts: readonly AccountBarsAccount[];
  selected: string | null;
  onSelect: (accountKey: string | null) => void;
  showBalance: boolean;
}) {
  const rows = useMemo(
    () =>
      aggregateSpendingByAccount(transactions, {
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
  const previous = useMemo(
    () =>
      previousTransactions
        ? aggregateSpendingByAccount(previousTransactions, {
            excludedTxIds,
            txSplits,
            txCategories,
            customCategories,
            refundCredits: previousRefundCredits,
          }).map((r) => ({ categoryId: r.accountKey, prevMinor: r.spentMinor }))
        : undefined,
    [
      previousTransactions,
      excludedTxIds,
      txSplits,
      txCategories,
      customCategories,
      previousRefundCredits,
    ],
  );

  // Один рахунок без фільтра нічого не розрізає: блок мовчить.
  if (rows.length < 2 && selected === null) return null;

  return (
    <AnalyticsSection title={title} data-testid="finyk-analytics-accounts">
      {selected !== null && (
        <div className="mb-2 flex items-center justify-between gap-3">
          <span className="text-style-label text-text">
            {t.filterActive.replace(
              "{account}",
              accountLabel(selected, accounts),
            )}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onSelect(null)}
          >
            {t.filterClear}
          </Button>
        </div>
      )}
      <CategoryBars
        data={rows.map((r) => ({
          categoryId: r.accountKey,
          label: accountLabel(r.accountKey, accounts),
          spent: r.spentMinor / 100,
        }))}
        previous={previous}
        showBalance={showBalance}
        onSelectCategory={(key) => onSelect(key === selected ? null : key)}
      />
    </AnalyticsSection>
  );
}
