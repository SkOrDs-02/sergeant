/**
 * Last validated: 2026-12-30
 * Status: Active
 *
 * Аркуш вибору категорії з пошуком: спільний для поля «Категорія»
 * (`CategoryPickerField`) і черги «Розібрати «Інше»».
 *
 * Дві колонки замість одного стовпця (рішення власника 2026-09-11, за
 * підтвердженим мокапом): повнорядкові чипи з довгими підписами кастомних
 * категорій розтягували аркуш удвічі довше, ніж потрібно, — прокрутка до
 * потрібного пункту ставала окремою проблемою. Пошук показується завжди
 * (без порогу за довжиною списку): і на короткому, і на довгому списку
 * дешевше набрати кілька літер, ніж гортати сітку.
 */
import { useMemo, useState, type ReactNode } from "react";

import { Input } from "@shared/components/ui/Input";
import { Sheet } from "@shared/components/ui/Sheet";
import { cn } from "@shared/lib/ui/cn";
import { CategorySwatch } from "./CategorySwatch";
import { stripLeadingEmoji } from "./txRowHelpers";

export interface CategoryPickerOption {
  id: string;
  label: string;
}

interface CategoryPickerSheetProps {
  open: boolean;
  onClose: () => void;
  categories: readonly CategoryPickerOption[];
  selectedId: string;
  onSelect: (id: string) => void;
  description?: ReactNode | undefined;
  /** Реальні персональні частоти; порядок масиву є порядком показу. */
  frequentIds?: readonly string[] | undefined;
  onReset?: (() => void) | undefined;
  resetLabel?: string | undefined;
  returnFocusFallback?: (() => HTMLElement | null) | undefined;
}

const copy = {
  all: "Усі категорії",
  frequent: "Часті",
  noResults: "Нічого не знайшов",
  search: "Знайди категорію",
  title: "Категорія",
} as const;

const NO_FREQUENT: readonly string[] = [];

export function CategoryPickerSheet({
  open,
  onClose,
  categories,
  selectedId,
  onSelect,
  description,
  frequentIds = NO_FREQUENT,
  onReset,
  resetLabel,
  returnFocusFallback,
}: CategoryPickerSheetProps) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("uk-UA");
    if (!needle) return categories;
    return categories.filter((category) =>
      stripLeadingEmoji(category.label)
        .toLocaleLowerCase("uk-UA")
        .includes(needle),
    );
  }, [categories, query]);
  const frequent = useMemo(() => {
    if (query || frequentIds.length === 0) return [];
    const byId = new Map(categories.map((category) => [category.id, category]));
    return frequentIds
      .map((id) => byId.get(id))
      .filter((category): category is CategoryPickerOption =>
        Boolean(category),
      );
  }, [categories, frequentIds, query]);
  const frequentSet = useMemo(
    () => new Set(frequent.map((category) => category.id)),
    [frequent],
  );
  const remaining = query
    ? filtered
    : filtered.filter((category) => !frequentSet.has(category.id));

  const close = () => {
    setQuery("");
    onClose();
  };

  const choose = (nextId: string) => {
    onSelect(nextId);
    close();
  };

  const reset = () => {
    onReset?.();
    close();
  };

  const renderOption = (category: CategoryPickerOption) => (
    <button
      key={category.id}
      type="button"
      aria-pressed={category.id === selectedId}
      aria-label={stripLeadingEmoji(category.label)}
      onClick={() => choose(category.id)}
      className={cn(
        "w-full touch-target rounded-lg px-2.5 py-2.5 text-left focus-ring",
        "flex items-center gap-2 transition-colors",
        category.id === selectedId
          ? "bg-text text-bg"
          : "bg-panel text-text hover:bg-panelHi",
      )}
    >
      <CategorySwatch
        categoryId={category.id}
        customCategories={categories}
        // На заливці чорнилом колір свотча зливається з нею в обох темах:
        // кільце кольору сторінки відділяє його.
        className={category.id === selectedId ? "ring-2 ring-bg" : undefined}
      />
      <span className="min-w-0 truncate text-style-body">
        {stripLeadingEmoji(category.label)}
      </span>
    </button>
  );

  return (
    <Sheet
      open={open}
      onClose={close}
      title={copy.title}
      description={description}
      zIndex={70}
      bodyClassName="space-y-4"
      returnFocusFallback={returnFocusFallback}
    >
      <Input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={copy.search}
        aria-label={copy.search}
      />
      {filtered.length === 0 ? (
        <p className="py-6 text-center text-style-body text-subtle">
          {copy.noResults}
        </p>
      ) : (
        <div className="space-y-4">
          {frequent.length > 0 && (
            <section className="space-y-2">
              <p className="text-style-caption text-subtle">{copy.frequent}</p>
              <div
                data-testid="category-picker-options"
                className="grid grid-cols-2 gap-2"
              >
                {frequent.map(renderOption)}
              </div>
            </section>
          )}
          {remaining.length > 0 && (
            <section className="space-y-2">
              {!query && (
                <p className="text-style-caption text-subtle">{copy.all}</p>
              )}
              <div
                data-testid="category-picker-options"
                className="grid grid-cols-2 gap-2"
              >
                {remaining.map(renderOption)}
              </div>
            </section>
          )}
        </div>
      )}
      {onReset && resetLabel && (
        <button
          type="button"
          onClick={reset}
          className="touch-target w-full rounded-lg border border-dashed border-line px-3 py-2.5 text-left text-style-body text-subtle transition-colors hover:border-muted hover:text-text"
        >
          <span className="inline-flex items-center gap-2">{resetLabel}</span>
        </button>
      )}
    </Sheet>
  );
}
