/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Склеює кнопку «Внести платіж» на картці з аркушем і мутаціями
 * (`useDebtPayment`), а ще дає пропозиції «Це повернення боргу?». Живе на
 * сторінці Активів і обслуговує обидві секції: пасиви й «Мені винні».
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  calcDebtRemaining,
  calcReceivableRemaining,
} from "@sergeant/finyk-domain/domain/debtEngine";
import type { DebtKind } from "@sergeant/finyk-domain/domain/debtPaymentCandidates";
import { DebtPaymentSheet } from "../components/DebtPaymentSheet";
import { DebtPaymentSuggestions } from "../components/DebtPaymentSuggestions";
import { useDebtPayment } from "../hooks/useDebtPayment";
import type { DebtPaymentTarget } from "../hooks/useDebtPaymentOperations";
import { useDebtPaymentSuggestions } from "../hooks/useDebtPaymentSuggestions";
import type { useAssetsState } from "./useAssetsState";

type State = ReturnType<typeof useAssetsState>;

export function useDebtPaymentFlow(
  state: State,
  kind: DebtKind,
): {
  /** `false`, коли сховище не дало мутацій (тестові стенди): кнопки немає. */
  available: boolean;
  open: (target: DebtPaymentTarget) => void;
  suggestions: ReactNode;
  sheet: ReactNode;
} {
  const {
    accounts,
    addManualExpense,
    removeManualExpense,
    setLinkedTxRole,
    dismissDebtPaymentSuggestion,
    manualDebts,
    receivables,
    excludedTxIds,
    showBalance,
    transactions,
    cashBalanceMinor,
    setTxPicker,
  } = state;
  const [target, setTarget] = useState<DebtPaymentTarget | null>(null);
  const { available, submit, link } = useDebtPayment({
    addManualExpense,
    removeManualExpense,
    setLinkedTxRole,
    showBalance,
  });
  const suggested = useDebtPaymentSuggestions({
    kinds: kind,
    manualDebts,
    receivables,
    pool: transactions,
    excludedTxIds,
    enabled: Boolean(dismissDebtPaymentSuggestion),
  });

  const remaining = target
    ? target.kind === "debt"
      ? calcDebtRemaining(target.item, transactions)
      : calcReceivableRemaining(target.item, transactions)
    : 0;
  const source = useMemo(
    () =>
      target && {
        target,
        transactions,
        linkedTxIds: suggested.linkedTxIds,
        hasBank: accounts.length > 0,
      },
    [target, transactions, suggested.linkedTxIds, accounts.length],
  );

  const sheet = (
    <DebtPaymentSheet
      source={source}
      remaining={remaining}
      cashExists={cashBalanceMinor !== null}
      showBalance={showBalance}
      onSubmit={(input) => {
        if (target) submit(target.kind, target.item, input);
        setTarget(null);
      }}
      onLink={(tx) => {
        if (target) link(target.kind, target.item, tx);
        setTarget(null);
      }}
      onBrowseAll={() => {
        if (!target) return;
        setTarget(null);
        setTxPicker({
          type: target.kind === "debt" ? "debt" : "recv",
          id: target.item.id,
        });
      }}
      onClose={() => setTarget(null)}
    />
  );

  const suggestions = (
    <DebtPaymentSuggestions
      suggestions={suggested.suggestions}
      showBalance={showBalance}
      onAccept={(s) => link(s.kind, s.item, s.tx)}
      onReject={(s) =>
        dismissDebtPaymentSuggestion?.(s.item.id, s.tx.id, s.kind)
      }
    />
  );

  return { available, open: setTarget, suggestions, sheet };
}
