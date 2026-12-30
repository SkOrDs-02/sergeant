/**
 * Last validated: 2026-09-11
 * Status: Active
 *
 * Поле «Категорія» для ручних і банківських операцій; сам вибір живе в
 * `CategoryPickerSheet`.
 */
import { useState } from "react";

import { Label } from "@shared/components/ui/FormField";
import { cn } from "@shared/lib/ui/cn";
import {
  CategoryPickerSheet,
  type CategoryPickerOption,
} from "./CategoryPickerSheet";
import { CategorySwatch } from "./CategorySwatch";
import { stripLeadingEmoji } from "./txRowHelpers";

interface CategoryPickerFieldProps {
  id?: string;
  label?: string;
  categories: readonly CategoryPickerOption[];
  selectedId: string;
  onSelect: (id: string) => void;
  error?: boolean;
  describedBy?: string | undefined;
  placeholder?: string;
  /** Реальні персональні частоти; порядок масиву є порядком показу. */
  frequentIds?: readonly string[];
  onReset?: (() => void) | undefined;
  resetLabel?: string | undefined;
}

const DEFAULT_PLACEHOLDER = "Обери категорію";

export function CategoryPickerField({
  id,
  label,
  categories,
  selectedId,
  onSelect,
  error = false,
  describedBy,
  placeholder = DEFAULT_PLACEHOLDER,
  frequentIds,
  onReset,
  resetLabel,
}: CategoryPickerFieldProps) {
  const [open, setOpen] = useState(false);
  const selected = categories.find((category) => category.id === selectedId);

  return (
    <div>
      {label && <Label htmlFor={id}>{label}</Label>}
      <button
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-describedby={describedBy}
        onClick={() => setOpen(true)}
        className={cn(
          "focus-ring w-full min-h-12 rounded-lg border bg-panelHi px-4",
          "flex items-center gap-2 text-left text-style-body",
          error ? "border-danger" : "border-control",
        )}
      >
        {selected ? (
          <>
            <CategorySwatch
              categoryId={selected.id}
              customCategories={categories}
            />
            <span className="min-w-0 truncate text-text">
              {stripLeadingEmoji(selected.label)}
            </span>
          </>
        ) : (
          <span className="text-subtle">{placeholder}</span>
        )}
      </button>

      <CategoryPickerSheet
        open={open}
        onClose={() => setOpen(false)}
        categories={categories}
        selectedId={selectedId}
        onSelect={onSelect}
        frequentIds={frequentIds}
        onReset={onReset}
        resetLabel={resetLabel}
      />
    </div>
  );
}
