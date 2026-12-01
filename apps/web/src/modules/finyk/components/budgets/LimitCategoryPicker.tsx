/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Пікер набору категорій ліміту: чипи обраних категорій, селект «додай ще» і
 * підказка про перекриття. Один на форму створення (`AddBudgetForm`) і на
 * редагування наявного ліміту (`LimitBudgetCard`), щоб набір категорій мав
 * однакову поведінку й однакову перевірку в обох місцях.
 *
 * Перекриття дозволене з попередженням (канон finyk.md § 4, «Мульти-категорійний
 * ліміт»), блокується лише точний дублікат: той самий набір категорій І той
 * самий період. Тижневий і місячний ліміт на одну категорію - різні ліміти:
 * для них показується попередження «витрати йдуть в обидва ліміти». Дублікат
 * показує помилка поруч, тож підказка для нього була б суперечливою і не
 * показується.
 */
import { memo, useMemo } from "react";
import { Icon } from "@shared/components/ui/Icon";
import { messages } from "@shared/i18n/uk";
import type { Budget } from "@sergeant/finyk-domain/domain/types";
import {
  findLimitCategoryOverlaps,
  formatLimitBudgetLabel,
} from "@sergeant/finyk-domain/domain/budget";
import { CategorySelector } from "../CategorySelector";
import { isExactLimitDuplicate, limitPeriodOf } from "./limitDuplicate";

export interface LimitCategoryOption {
  id: string;
  label?: string;
}

interface LimitCategoryPickerProps {
  categoryIds: readonly string[];
  expenseCategoryList: readonly LimitCategoryOption[];
  existingBudgets: readonly Budget[];
  /** Ліміт, що редагується: його власні категорії не є «перекриттям». */
  excludeBudgetId?: string | undefined;
  /** Період ліміту, що створюється/редагується; без нього дублікат = той самий набір. */
  period?: string | undefined;
  resolveLabel: (id: string) => string;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
  disabled?: boolean | undefined;
  error?: string | undefined;
}

function LimitCategoryPickerComponent({
  categoryIds,
  expenseCategoryList,
  existingBudgets,
  excludeBudgetId,
  period,
  resolveLabel,
  onAdd,
  onRemove,
  disabled = false,
  error,
}: LimitCategoryPickerProps) {
  const overlaps = useMemo(
    () =>
      findLimitCategoryOverlaps(
        categoryIds,
        existingBudgets,
        excludeBudgetId ? { excludeBudgetId } : {},
      ).filter(
        (o) =>
          !isExactLimitDuplicate(
            o.budget,
            categoryIds,
            period ?? limitPeriodOf(o.budget),
          ),
      ),
    [categoryIds, existingBudgets, excludeBudgetId, period],
  );
  const selectable = useMemo(
    () =>
      expenseCategoryList.filter(
        (c) => c.id !== "income" && !categoryIds.includes(c.id),
      ),
    [expenseCategoryList, categoryIds],
  );

  return (
    <div>
      {categoryIds.length > 0 && (
        <ul
          className="mb-2 space-y-1.5"
          aria-label={messages.finyk.limitCategoryPicker.selectedAria}
        >
          {categoryIds.map((id) => (
            <li
              key={id}
              className="flex items-center justify-between gap-2 rounded-panel border border-line bg-bg px-3 py-1.5"
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className="text-style-label text-text truncate">
                  {resolveLabel(id)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => onRemove(id)}
                disabled={disabled}
                aria-label={`Прибрати категорію ${resolveLabel(id)}`}
                className="touch-target flex items-center justify-center rounded-lg text-muted hover:text-text transition-colors"
              >
                <Icon name="close" size="md" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <CategorySelector
        value=""
        onChange={onAdd}
        placeholder={
          categoryIds.length === 0
            ? messages.finyk.limitCategoryPicker.placeholderFirst
            : messages.finyk.limitCategoryPicker.placeholderMore
        }
        categories={selectable}
      />
      {error && (
        <p
          className="mt-1 text-style-caption text-danger-strong bg-panel rounded-panel px-3 py-2"
          role="alert"
        >
          {error}
        </p>
      )}
      {overlaps.length > 0 && (
        <p
          className="mt-1 text-style-caption text-subtle bg-bg rounded-panel px-3 py-2"
          role="status"
        >
          {overlaps
            .map(
              (o) =>
                `${o.categoryIds
                  .map((id) => `«${resolveLabel(id)}»`)
                  .join(", ")} вже є в ліміті «${formatLimitBudgetLabel(
                  o.budget,
                  resolveLabel,
                )}»`,
            )
            .join("; ")}
          {": витрати йдуть в обидва ліміти."}
        </p>
      )}
    </div>
  );
}

export const LimitCategoryPicker = memo(LimitCategoryPickerComponent);
