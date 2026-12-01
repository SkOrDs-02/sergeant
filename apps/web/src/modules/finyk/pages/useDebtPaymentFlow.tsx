/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Склеює кнопку «Внести платіж» на картці з аркушем і мутацією
 * (`useDebtPayment`). Живе на сторінці Активів і обслуговує обидві секції:
 * пасиви й «Мені винні».
 */
import { useState, type ReactNode } from "react";
import {
  calcDebtRemaining,
  calcReceivableRemaining,
  type Debt,
  type Receivable,
} from "@sergeant/finyk-domain/domain/debtEngine";
import { DebtPaymentSheet } from "../components/DebtPaymentSheet";
import { useDebtPayment } from "../hooks/useDebtPayment";
import type { useAssetsState } from "./useAssetsState";

type State = ReturnType<typeof useAssetsState>;

type Target =
  { kind: "debt"; item: Debt } | { kind: "receivable"; item: Receivable };

export function useDebtPaymentFlow(state: State): {
  /** `false`, коли сховище не дало мутацій (тестові стенди): кнопки немає. */
  available: boolean;
  open: (target: Target) => void;
  sheet: ReactNode;
} {
  const {
    addManualExpense,
    removeManualExpense,
    setLinkedTxRole,
    showBalance,
    transactions,
    cashBalanceMinor,
  } = state;
  const [target, setTarget] = useState<Target | null>(null);
  const { available, submit } = useDebtPayment({
    addManualExpense,
    removeManualExpense,
    setLinkedTxRole,
    showBalance,
  });

  const remaining = target
    ? target.kind === "debt"
      ? calcDebtRemaining(target.item, transactions)
      : calcReceivableRemaining(target.item, transactions)
    : 0;

  const sheet = (
    <DebtPaymentSheet
      open={target !== null}
      isReceivable={target?.kind === "receivable"}
      name={target?.item.name ?? ""}
      remaining={remaining}
      cashExists={cashBalanceMinor !== null}
      showBalance={showBalance}
      onSubmit={(input) => {
        if (target) submit(target.kind, target.item, input);
        setTarget(null);
      }}
      onClose={() => setTarget(null)}
    />
  );

  return { available, open: setTarget, sheet };
}
