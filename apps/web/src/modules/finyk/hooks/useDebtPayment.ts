/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * «Внести платіж» по боргу / «Отримав платіж» по дебіторці (IW3 п.1): одна
 * дія створює ручну операцію й одразу привʼязує її роллю `payment`, тими самими
 * мутаціями сховища, що й пікер (`addManualExpense` + `setLinkedTxRole`).
 *
 * Стат-поведінка та сама, що в операції, привʼязаної через пікер: витрата
 * категорії `debt` лишається звичайною витратою «Борги та кредити», а
 * надходження по дебіторці виходить зі статистики, бо `linkedTxIds`
 * дебіторок входять в excluded-set (`buildFinykExcludedTxIds`). Окремого
 * механізму тут немає.
 *
 * Один undo-тост: `removeManualExpense` знімає і запис, і його привʼязки з
 * усіх боргів та дебіторок.
 */
import { useCallback } from "react";
import { manualLinkKey } from "@sergeant/finyk-domain/domain/debtLinkKeys";
import type { SetLinkedTxRole } from "@sergeant/finyk-domain/domain/debtEngine";
import { messages } from "@shared/i18n";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { toExpenseInstant } from "../components/manualExpenseForm";
import { formatRest } from "../components/DebtPaymentSheet";
import type { DebtPaymentInput } from "../components/DebtPaymentSheet";
import { HIDDEN_AMOUNT_MASK } from "../lib/balanceVisibility";
import type { ManualExpense } from "./useStorage.types";

const t = messages.finyk.debtAssets;

export interface DebtPaymentDeps {
  addManualExpense?:
    ((expense: Partial<ManualExpense>) => ManualExpense) | undefined;
  removeManualExpense?: ((id: string) => unknown) | undefined;
  setLinkedTxRole: SetLinkedTxRole;
  showBalance: boolean;
}

export function useDebtPayment({
  addManualExpense,
  removeManualExpense,
  setLinkedTxRole,
  showBalance,
}: DebtPaymentDeps) {
  const toast = useToast();
  const available = Boolean(addManualExpense && removeManualExpense);

  const submit = useCallback(
    (
      kind: "debt" | "receivable",
      item: { id: string; name?: string | undefined },
      input: DebtPaymentInput,
    ) => {
      if (!addManualExpense || !removeManualExpense) return;
      const isReceivable = kind === "receivable";
      const name = item.name ?? "";
      const entry = addManualExpense({
        date: toExpenseInstant(input.dayKey),
        description:
          input.note ||
          (isReceivable ? t.receiptExpenseNote : t.paymentExpenseNote).replace(
            "{name}",
            name,
          ),
        amount: input.amount,
        category: isReceivable ? "debt-income" : "debt",
        kind: isReceivable ? "income" : "expense",
        ...(input.account === "cash" ? { account: "cash" as const } : {}),
      });
      setLinkedTxRole(
        item.id,
        manualLinkKey(entry.id),
        kind,
        "payment",
        input.amount,
      );
      showUndoToast(toast, {
        msg: (isReceivable ? t.receiptToast : t.paymentToast)
          .replace(
            "{amount}",
            showBalance ? formatRest(input.amount) : HIDDEN_AMOUNT_MASK,
          )
          .replace("{name}", name),
        onUndo: () => {
          removeManualExpense(entry.id);
        },
      });
    },
    [
      addManualExpense,
      removeManualExpense,
      setLinkedTxRole,
      showBalance,
      toast,
    ],
  );

  return { available, submit };
}
