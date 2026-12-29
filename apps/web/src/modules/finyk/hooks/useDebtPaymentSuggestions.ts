/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Пропозиції «Це повернення боргу «…»?» для Активів і «Операцій». Збіг рахує
 * домен (`findDebtPaymentCandidates`) за іменем і сумою, без моделі. Одна
 * операція пропонується одному запису: після «Ні» черга доходить до
 * наступного. Відмова лежить у самому записі (`autoLinkDismissedTxIds`), тож
 * діє на всіх пристроях.
 */
import { useMemo } from "react";
import {
  calcDebtRemaining,
  calcReceivableRemaining,
  isDebtArchived,
  type Debt,
  type Receivable,
} from "@sergeant/finyk-domain/domain/debtEngine";
import {
  findDebtPaymentCandidates,
  type DebtKind,
} from "@sergeant/finyk-domain/domain/debtPaymentCandidates";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

export interface DebtPaymentSuggestion {
  kind: DebtKind;
  item: { id: string; name?: string };
  tx: Transaction;
}

export interface UseDebtPaymentSuggestionsArgs {
  /** Одна секція Активів або обидві («Операції»). */
  kinds: DebtKind | "all";
  manualDebts: readonly Debt[];
  receivables: readonly Receivable[];
  /** Операції, серед яких шукаємо (і платіж, і виникнення боргу). */
  pool: readonly Transaction[];
  /** Лише ці операції пропонувати; без набору пропонуємо весь `pool`. */
  visibleTx?: readonly Transaction[] | undefined;
  /** Приховані, перекази, скасовані. */
  excludedTxIds: ReadonlySet<string>;
  /** Ноги ще не підтверджених пар «схоже на переказ». */
  skipTxIds?: ReadonlySet<string> | undefined;
  enabled: boolean;
}

export function useDebtPaymentSuggestions({
  kinds,
  manualDebts,
  receivables,
  pool,
  visibleTx,
  excludedTxIds,
  skipTxIds,
  enabled,
}: UseDebtPaymentSuggestionsArgs) {
  const linkedTxIds = useMemo(
    () =>
      [...manualDebts, ...receivables].flatMap(
        (item) => item.linkedTxIds ?? [],
      ),
    [manualDebts, receivables],
  );

  const suggestions = useMemo<DebtPaymentSuggestion[]>(() => {
    if (!enabled) return [];
    const targets = [
      ...(kinds === "debt" ? [] : receivables).map((item) => ({
        kind: "receivable" as const,
        item,
        remaining: calcReceivableRemaining(item, pool),
      })),
      ...(kinds === "receivable" ? [] : manualDebts).map((item) => ({
        kind: "debt" as const,
        item,
        remaining: calcDebtRemaining(item, pool),
      })),
    ].filter((t) => t.remaining > 0 && !isDebtArchived(t.item));
    if (targets.length === 0) return [];

    const visible = visibleTx && new Set(visibleTx.map((tx) => tx.id));
    const taken = new Set<string>();
    const out: DebtPaymentSuggestion[] = [];
    for (const { kind, item, remaining } of targets) {
      for (const { tx, likely } of findDebtPaymentCandidates({
        kind,
        item,
        remaining,
        transactions: pool,
        linkedTxIds,
      })) {
        // Ймовірні стоять першими.
        if (!likely) break;
        if (
          taken.has(tx.id) ||
          excludedTxIds.has(tx.id) ||
          skipTxIds?.has(tx.id) ||
          (visible && !visible.has(tx.id))
        ) {
          continue;
        }
        taken.add(tx.id);
        out.push({ kind, item, tx });
      }
    }
    return out;
  }, [
    enabled,
    kinds,
    receivables,
    manualDebts,
    pool,
    visibleTx,
    excludedTxIds,
    skipTxIds,
    linkedTxIds,
  ]);

  return { suggestions, linkedTxIds };
}
