import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { formatAnalyticsPeriod } from "../../lib/analyticsPeriodLabel";
import { formatDayFilterDate, isDayFilterKey } from "./transactionsLib";
import { messages } from "@shared/i18n/uk";
import type { useTransactionFilters } from "./useTransactionFilters";
import { Button } from "@shared/components/ui/Button";

interface TransactionsFilterChipProps {
  label: string;
  clearLabel: string;
  clearAria: string;
  onClear?: (() => void) | undefined;
}

/** Плашка звуження списку (день або період Аналітики) з кнопкою зняття. */
export function TransactionsFilterChip({
  label,
  clearLabel,
  clearAria,
  onClear,
}: TransactionsFilterChipProps) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-panel border border-line bg-panel px-3 py-2">
      <span className="text-style-caption text-text">{label}</span>
      {onClear && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={onClear}
          aria-label={clearAria}
        >
          {clearLabel}
        </Button>
      )}
    </div>
  );
}

export function TransactionDateFilters({
  dayFilter,
  handleClearDayFilter,
  filters,
}: {
  dayFilter: string | null | undefined;
  handleClearDayFilter: () => void;
  filters: Pick<
    ReturnType<typeof useTransactionFilters>,
    "rangeFilter" | "clearRangeFilter"
  >;
}) {
  // Чіп дня — той самий візуальний блок для «сьогодні» (Overview, рядок
  // «Операції за сьогодні») і для конкретної дати (тап по клітинці
  // `MonthStrip`); різниться лише лівий текст, кнопка «Усі дні» спільна.
  const isDayFilterValid =
    dayFilter === "today" || (dayFilter != null && isDayFilterKey(dayFilter));
  const dayFilterLabel =
    dayFilter === "today"
      ? messages.finyk.todayFilter.label
      : dayFilter && isDayFilterValid
        ? formatDayFilterDate(dayFilter)
        : "";

  return (
    <>
      {isDayFilterValid && (
        <TransactionsFilterChip
          label={dayFilterLabel}
          clearLabel={messages.finyk.todayFilter.showAll}
          clearAria={messages.finyk.todayFilter.showAllAria}
          onClear={handleClearDayFilter}
        />
      )}
      {filters.rangeFilter && (
        <TransactionsFilterChip
          label={formatAnalyticsPeriod(
            { kind: "range", ...filters.rangeFilter },
            getKyivDayKey(),
          )}
          clearLabel={messages.finyk.analyticsPage.rangeChipClear}
          clearAria={messages.finyk.analyticsPage.rangeChipAria}
          onClear={filters.clearRangeFilter}
        />
      )}
    </>
  );
}
