/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * «Дублювати» ручну операцію: prefill форми додавання даними оригіналу
 * (сума, назва, категорія, тип, рахунок, теги) з датою «сьогодні». Стан
 * живе окремо від `FinykApp.tsx` заради Hard Rule #18.
 */
import { useCallback, useState } from "react";
import { toKyivISODate } from "@sergeant/shared";
import type { ManualExpense } from "@sergeant/finyk-domain/domain/personalization";
import { manualLinkKey } from "@sergeant/finyk-domain/domain/debtLinkKeys";

export interface ManualExpensePrefill {
  category: string | null;
  description: string | null;
  amount: number | null;
  kind: "expense" | "income";
  account: "cash" | null;
  tags: readonly string[];
  date: string;
}

export function buildDuplicatePrefill(
  expense: ManualExpense,
  tags: readonly string[],
): ManualExpensePrefill {
  return {
    category: expense.category ?? null,
    description: expense.description ?? null,
    amount: Math.abs(Number(expense.amount) || 0),
    kind: expense.kind === "income" ? "income" : "expense",
    account: expense.account === "cash" ? "cash" : null,
    tags: [...tags],
    date: toKyivISODate(),
  };
}

/** Пропси prefill-у для `ManualExpenseSheet` (лише ключі з значенням). */
export function prefillSheetProps(prefill: ManualExpensePrefill | null): {
  initialAmount?: number;
  initialDate?: string;
  initialKind?: "expense" | "income";
  initialAccount?: "cash" | null;
  initialTags?: readonly string[];
} {
  if (!prefill) return {};
  return {
    ...(prefill.amount !== null ? { initialAmount: prefill.amount } : {}),
    initialDate: prefill.date,
    initialKind: prefill.kind,
    initialAccount: prefill.account,
    initialTags: prefill.tags,
  };
}

export function useManualExpenseDuplicate(opts: { openAddSheet: () => void }): {
  prefill: ManualExpensePrefill | null;
  sheetProps: ReturnType<typeof prefillSheetProps>;
  startDuplicate: (expense: ManualExpense, tags: readonly string[]) => void;
  /** «Дублювати» із аркуша редагування: теги беруться з мапи `txTags`. */
  duplicateEditing: (
    expense: ManualExpense,
    txTags: Readonly<Record<string, readonly string[] | undefined>>,
  ) => void;
  clearPrefill: () => void;
} {
  const { openAddSheet } = opts;
  const [prefill, setPrefill] = useState<ManualExpensePrefill | null>(null);
  const startDuplicate = useCallback(
    (expense: ManualExpense, tags: readonly string[]) => {
      setPrefill(buildDuplicatePrefill(expense, tags));
      openAddSheet();
    },
    [openAddSheet],
  );
  const duplicateEditing = useCallback(
    (
      expense: ManualExpense,
      txTags: Readonly<Record<string, readonly string[] | undefined>>,
    ) => startDuplicate(expense, txTags[manualLinkKey(expense.id)] ?? []),
    [startDuplicate],
  );
  const clearPrefill = useCallback(() => setPrefill(null), []);
  const sheetProps = prefillSheetProps(prefill);
  return {
    prefill,
    sheetProps,
    startDuplicate,
    duplicateEditing,
    clearPrefill,
  };
}
