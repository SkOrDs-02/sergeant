/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Режим «Карткою» у формі платежу за боргом: вибір наявної операції замість
 * створення нової. Ймовірна операція вже обрана, тож лишається один тап.
 */
import { useState } from "react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { Button } from "@shared/components/ui/Button";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { messages } from "@shared/i18n";
import type { DebtPaymentOperations } from "../hooks/useDebtPaymentOperations";
import { HIDDEN_AMOUNT_MASK } from "../lib/balanceVisibility";
import { debtTxAmount, debtTxDay, debtTxTitle } from "../lib/debtPaymentText";
import { OverRestNotice } from "./OverRestNotice";

const t = messages.finyk.debtAssets;

export function DebtPaymentOperationPicker({
  operations,
  isReceivable,
  remaining,
  showBalance,
  onLink,
  onBrowseAll,
  onManual,
}: {
  operations: DebtPaymentOperations;
  isReceivable: boolean;
  remaining: number;
  showBalance: boolean;
  onLink: (tx: Transaction) => void;
  onBrowseAll: () => void;
  onManual: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const { candidates, loading, failed, retry } = operations;
  const selected =
    candidates.find((c) => c.tx.id === picked) ??
    candidates.find((c) => c.likely);

  return (
    <div className="space-y-3">
      <p className="text-style-caption text-muted">
        {candidates.length > 0 || loading || failed
          ? t.cardHint
          : isReceivable
            ? t.noReceipts
            : t.noPayments}
      </p>
      {candidates.length > 0 && (
        <ChoiceGroup
          variant="rows"
          ariaLabel={t.operationsLabel}
          value={selected?.tx.id ?? null}
          onChange={setPicked}
          items={candidates.map(({ tx, likely }) => ({
            value: tx.id,
            label: (
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate">{debtTxTitle(tx)}</span>
                <span className="shrink-0 tabular-nums">
                  {showBalance ? debtTxAmount(tx) : HIDDEN_AMOUNT_MASK}
                </span>
              </span>
            ),
            description: [
              debtTxDay(tx),
              likely && (isReceivable ? t.likelyReceipt : t.likelyPayment),
            ]
              .filter(Boolean)
              .join(" · "),
          }))}
        />
      )}
      {loading && (
        <div role="status" aria-label={t.operationsLoading}>
          <Skeleton className="h-14 rounded-panel" />
        </div>
      )}
      {failed && (
        <div className="space-y-2">
          <p
            role="alert"
            className="text-style-caption text-danger-strong dark:text-danger"
          >
            {t.operationsError}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            {t.operationsRetry}
          </Button>
        </div>
      )}
      {selected && (
        <OverRestNotice
          amount={Math.abs(selected.tx.amount) / 100}
          remaining={remaining}
          showBalance={showBalance}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="solid"
          tone="ink"
          size="sm"
          disabled={!selected}
          onClick={() => selected && onLink(selected.tx)}
        >
          {t.link}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onBrowseAll}>
          {t.allOperations}
        </Button>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full"
        onClick={onManual}
      >
        {t.recordManually}
      </Button>
    </div>
  );
}
