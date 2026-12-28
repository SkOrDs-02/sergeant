/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Операції для вибору у формі «Внести платіж» / «Отримав платіж». Банківські
 * беремо за 90 днів (`useLinkableTransactions`): на сторінці Активів у памʼяті
 * лише поточний місяць, а повернення могло прийти раніше. Викликати лише з
 * відкритої форми: запит іде при монтуванні.
 */
import { useMemo } from "react";
import {
  findDebtPaymentCandidates,
  type DebtPaymentCandidate,
} from "@sergeant/finyk-domain/domain/debtPaymentCandidates";
import type {
  Debt,
  Receivable,
} from "@sergeant/finyk-domain/domain/debtEngine";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { useLinkableTransactions } from "./useLinkableTransactions";

/** Скільки операцій показує форма; решта за «Усі операції». */
const MAX_SHOWN = 5;

export type DebtPaymentTarget =
  { kind: "debt"; item: Debt } | { kind: "receivable"; item: Receivable };

export interface DebtPaymentOperationsSource {
  target: DebtPaymentTarget;
  /** Поточний місяць і ручні записи. */
  transactions: readonly Transaction[];
  linkedTxIds: readonly string[];
  /** Є банківські рахунки: без них запиту по історію немає. */
  hasBank: boolean;
}

export interface DebtPaymentOperations {
  candidates: DebtPaymentCandidate<Transaction>[];
  loading: boolean;
  failed: boolean;
  retry: () => void;
}

export function useDebtPaymentOperations(
  { target, transactions, linkedTxIds, hasBank }: DebtPaymentOperationsSource,
  remaining: number,
): DebtPaymentOperations {
  const linkable = useLinkableTransactions({
    month: "",
    enabled: hasBank,
    base: transactions,
  });
  const candidates = useMemo(
    () =>
      findDebtPaymentCandidates({
        kind: target.kind,
        item: target.item,
        remaining,
        transactions: linkable.transactions,
        linkedTxIds,
      }).slice(0, MAX_SHOWN),
    [target, remaining, linkable.transactions, linkedTxIds],
  );
  return {
    candidates,
    loading: linkable.loading,
    failed: Boolean(linkable.error),
    retry: linkable.refetch,
  };
}
