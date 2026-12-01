/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Заголовок місяця в режимі «Шукати в усіх місяцях» (IW1): назва місяця,
 * кількість операцій і підсумок. Не згортається: згортаються лише дні під ним.
 */
import { formatMonthYear } from "@shared/lib/time/formatDate";
import { MaskedAmount } from "@shared/components/ui/MaskedAmount";
import { Money } from "@shared/components/ui/Money";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import type { DaySummary } from "./transactionsLib";

export interface TransactionMonthHeaderProps {
  /** `YYYY-MM` київського місяця. */
  monthKey: string;
  summary: DaySummary;
  masked?: boolean;
}

export function formatMonthKeyLabel(monthKey: string): string {
  const [y = 1970, m = 1] = monthKey.split("-").map(Number);
  return formatMonthYear(new Date(y, m - 1, 1), { capitalize: true });
}

export function TransactionMonthHeader({
  monthKey,
  summary,
  masked = false,
}: TransactionMonthHeaderProps) {
  return (
    <div
      role="heading"
      aria-level={2}
      className="flex items-center justify-between gap-2 px-1 pb-1.5 pt-2 text-style-label font-semibold text-text"
    >
      <span className="min-w-0 truncate">
        {formatMonthKeyLabel(monthKey)}
        <span className="ml-2 text-style-caption font-semibold text-muted tabular-nums">
          · {summary.count}
        </span>
      </span>
      {summary.statCount > 0 && (
        <span className="shrink-0 tabular-nums">
          <MaskedAmount
            masked={masked}
            interactive={false}
            label={finykOpsMessages.scope.monthSumLabel}
          >
            <Money amount={summary.total / 100} signed kopecks tone="inherit" />
          </MaskedAmount>
        </span>
      )}
    </div>
  );
}
