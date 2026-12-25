/**
 * Last validated: 2026-12-25
 * Status: Active
 *
 * Рядок ліміту під категорією у формі витрати: що буде з лімітом уже з цією
 * сумою. Попереджає, але записати не заважає (рішення власника 2026-12-25).
 */
import { useMemo } from "react";
import { cn } from "@shared/lib/ui/cn";
import { Money } from "@shared/components/ui/Money";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { resolveExpenseCategoryMeta } from "@sergeant/finyk-domain/domain/categories";
import {
  formatLimitBudgetLabel,
  previewLimitWithDraft,
} from "@sergeant/finyk-domain/domain/budget";
import { manualExpenseToTransaction } from "@sergeant/finyk-domain/domain/transactions";
import { useFinykStatTransactions } from "../hooks/useFinykStatTransactions";
import { savedExpenseInstant } from "./manualExpenseForm";

const t = finykPagesMessages.limitPreview;
const plan = finykPagesMessages.plan;

/** Копійки видно, лише коли вони є: людина звіряє це число з карткою ліміту. */
function Sum({ value }: { value: number }) {
  return (
    <Money
      amount={value}
      kopecks={Math.round(value * 100) % 100 !== 0}
      tone="inherit"
    />
  );
}

interface ManualExpenseLimitPreviewProps {
  /** Id збереженого запису, коли його редагують. */
  expenseId: string | null;
  amount: number;
  category: string;
  /** День запису, `YYYY-MM-DD`. */
  date: string;
  /** Мить збереженого запису, коли його редагують. */
  initialDate?: string | undefined;
}

export function ManualExpenseLimitPreview({
  expenseId,
  amount,
  category,
  date,
  initialDate,
}: ManualExpenseLimitPreviewProps) {
  const { statTransactions, slots, refundCredits } = useFinykStatTransactions();
  const { budgets, txCategories, txSplits, customCategories, showBalance } =
    slots;

  const preview = useMemo(() => {
    if (!(amount > 0) || !category || !date) return null;
    const draft = manualExpenseToTransaction({
      id: expenseId ?? "draft",
      amount,
      category,
      date: savedExpenseInstant(date, initialDate),
      kind: "expense",
    });
    // Прихований чи виключений зі статистики запис ліміт не рахує й після
    // правки, а розбитий рахує за частинами, яких форма не міняє.
    if (
      expenseId &&
      ((txSplits[expenseId] ?? txSplits[draft.id])?.length ||
        !statTransactions.some((tx) => tx.id === draft.id))
    ) {
      return null;
    }
    return previewLimitWithDraft(budgets, statTransactions, draft, {
      txCategories,
      txSplits,
      customCategories,
      refundCredits,
    });
  }, [
    amount,
    category,
    date,
    initialDate,
    expenseId,
    budgets,
    statTransactions,
    txCategories,
    txSplits,
    customCategories,
    refundCredits,
  ]);

  if (!preview) return null;

  const { usage, remainingBefore } = preview;
  const { budget, categoryIds, limit, spent, overLimit, warnLimit } = usage;
  const overKopecks = Math.round((spent - limit) * 100);
  const scope = [
    categoryIds.length > 1
      ? formatLimitBudgetLabel(
          budget,
          (id) => resolveExpenseCategoryMeta(id, customCategories)?.label,
        )
      : null,
    budget.period === "week"
      ? plan.weekly
      : budget.period === "one_time"
        ? plan.oneTime
        : null,
  ].filter(Boolean);

  const headline =
    overLimit && overKopecks <= 0 ? (
      t.exhausted
    ) : !showBalance ? (
      overLimit ? (
        t.hiddenOver
      ) : (
        t.hiddenOk
      )
    ) : !overLimit ? (
      <>
        {t.left} <Sum value={limit - spent} />
      </>
    ) : (
      <>
        {t.over} <Sum value={overKopecks / 100} /> {t.overTail}
      </>
    );

  const detail = !showBalance ? null : !overLimit ? (
    <>
      {t.of} <Money amount={limit} tone="inherit" />
    </>
  ) : remainingBefore > 0 ? (
    <>
      {t.wasLeft} <Sum value={remainingBefore} />
    </>
  ) : (
    t.wasOver
  );

  return (
    <div className="mt-2" data-testid="expense-limit-preview">
      <span
        aria-hidden="true"
        className="block h-1.5 overflow-hidden rounded-[3px] bg-line"
      >
        <span
          className={cn(
            "block h-full rounded-[3px]",
            overLimit ? "bg-danger" : warnLimit ? "bg-warning" : "bg-finyk",
          )}
          style={{ width: `${Math.min(100, usage.pctRaw)}%` }}
        />
      </span>
      <p
        role="status"
        className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-style-caption tabular-nums"
      >
        <span
          className={cn(
            "font-semibold",
            overLimit ? "text-danger-strong dark:text-danger" : "text-text",
          )}
        >
          {headline}
        </span>
        <span className="text-muted">
          {detail}
          {scope.length > 0 && ` · ${scope.join(" · ")}`}
        </span>
      </p>
    </div>
  );
}
