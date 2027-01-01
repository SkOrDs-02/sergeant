// Status: Active
import { useState } from "react";
import type { AnalyticsUrlState } from "../lib/analyticsUrlState";
import type { FinykNavigate } from "./useFinykRoute";
import { useOptionalLocation } from "./useUrlStateSync";

interface CategorySelection {
  categoryFilter: string;
  categoryMonth: { year: number; month: number };
  categoryRange: { fromKey: string; toKey: string } | null;
}

// Вибір для Операцій одноразовий. Для повернення зберігаємо окремо
// рядок і стан списку, привʼязані до конкретного запису історії Аналізу.
export function useCategoryDrilldown(navigate: FinykNavigate) {
  const key = useOptionalLocation()?.key;
  const [origin, setOrigin] = useState<{
    key: string;
    id: string;
    expanded: boolean;
  } | null>(null);
  const [selection, setSelection] = useState<CategorySelection | null>(null);
  const returning = origin?.key === key ? origin : null;

  function onSelectCategory(
    id: string,
    { period, accountFilter, tagFilter }: AnalyticsUrlState,
    expanded = false,
  ) {
    if (key) setOrigin({ key, id, expanded });
    const params = new URLSearchParams();
    if (accountFilter) params.set("acc", accountFilter);
    if (tagFilter) params.set("tag", tagFilter);
    // Категорію і період задаємо до переходу, щоб не мигнув повний список.
    // Місяць списку визначає останній день вибраного періоду.
    const { fromKey, toKey } = period;
    setSelection({
      categoryFilter: id,
      categoryMonth: {
        year: Number(toKey.slice(0, 4)),
        month: Number(toKey.slice(5, 7)),
      },
      categoryRange: period.kind === "month" ? null : { fromKey, toKey },
    });
    navigate(
      params.size ? "transactions?" + params.toString() : "transactions",
    );
  }
  return {
    analytics: {
      onSelectCategory,
      restoreCategoryId: returning?.id,
      restoreExpanded: returning?.expanded,
    },
    transactions: {
      categoryFilter: selection?.categoryFilter ?? null,
      categoryMonth: selection?.categoryMonth ?? null,
      categoryRange: selection?.categoryRange ?? null,
      onClearCategoryFilter: () => setSelection(null),
    },
  };
}
