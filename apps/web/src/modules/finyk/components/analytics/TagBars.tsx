import { useMemo } from "react";
import {
  aggregateSpendingByTag,
  type TxTagsMap,
} from "@sergeant/finyk-domain/domain/tags";
import type {
  Transaction,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { AnalyticsSection } from "./AnalyticsSection";
import { CategoryBars } from "./CategoryBars";

const t = messages.finyk.tags;

/**
 * «За тегами» (Р6.4): мова H через `CategoryBars`. Кожен тег рахує повну
 * суму своїх операцій, тож рядка «Разом» немає. Тап по тегу фільтрує всю Аналітику, як у «За рахунками».
 */
export function TagBars({
  transactions,
  previousTransactions,
  txTags,
  excludedTxIds,
  txSplits,
  selected,
  onSelect,
  showBalance,
}: {
  transactions: readonly Transaction[];
  previousTransactions: readonly Transaction[] | null;
  txTags: TxTagsMap;
  excludedTxIds: Set<string> | Iterable<string>;
  txSplits: TxSplitsMap;
  selected: string | null;
  onSelect: (tagKey: string | null) => void;
  showBalance: boolean;
}) {
  const opts = useMemo(
    () => ({ excludedTxIds: new Set(excludedTxIds), txSplits }),
    [excludedTxIds, txSplits],
  );
  const rows = useMemo(
    () => aggregateSpendingByTag(transactions, txTags, opts),
    [transactions, txTags, opts],
  );
  const previous = useMemo(
    () =>
      previousTransactions
        ? aggregateSpendingByTag(previousTransactions, txTags, opts).map(
            (r) => ({ categoryId: r.key, prevMinor: r.spentMinor }),
          )
        : undefined,
    [previousTransactions, txTags, opts],
  );

  if (rows.length === 0 && selected === null) return null;
  const selectedLabel = rows.find((r) => r.key === selected)?.label ?? selected;

  return (
    <AnalyticsSection
      title={t.analyticsTitle}
      data-testid="finyk-analytics-tags"
    >
      {selected !== null && (
        <div className="mb-2 flex items-center justify-between gap-3">
          <span className="text-style-label text-text">
            {t.filterActive.replace("{tag}", selectedLabel ?? "")}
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
          categoryId: r.key,
          label: r.label,
          spent: r.spentMinor / 100,
        }))}
        previous={previous}
        showBalance={showBalance}
        onSelectCategory={(key) => onSelect(key === selected ? null : key)}
      />
      <p className="mt-2 text-style-caption text-muted">{t.analyticsNote}</p>
    </AnalyticsSection>
  );
}
