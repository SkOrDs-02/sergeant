/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Склеює кнопку «Внести платіж» на картці з аркушем і мутаціями
 * (`useDebtPayment`). Живе на сторінці Активів і обслуговує обидві секції:
 * пасиви й «Мені винні».
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  calcDebtRemaining,
  calcReceivableRemaining,
} from "@sergeant/finyk-domain/domain/debtEngine";
import { DebtPaymentSheet } from "../components/DebtPaymentSheet";
import { useDebtPayment } from "../hooks/useDebtPayment";
import type { DebtPaymentTarget } from "../hooks/useDebtPaymentOperations";
import type { useAssetsState } from "./useAssetsState";

type State = ReturnType<typeof useAssetsState>;

export function useDebtPaymentFlow(state: State): {
  /** `false`, коли сховище не дало мутацій (тестові стенди): кнопки немає. */
  available: boolean;
  open: (target: DebtPaymentTarget) => void;
  sheet: ReactNode;
} {
  const {
    accounts,
    addManualExpense,
    removeManualExpense,
    setLinkedTxRole,
    manualDebts,
    receivables,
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
  const linkedTxIds = useMemo(
    () =>
      [...manualDebts, ...receivables].flatMap(
        (item) => item.linkedTxIds ?? [],
      ),
    [manualDebts, receivables],
  );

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
        linkedTxIds,
        hasBank: accounts.length > 0,
      },
    [target, transactions, linkedTxIds, accounts.length],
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

  return { available, open: setTarget, sheet };
}
