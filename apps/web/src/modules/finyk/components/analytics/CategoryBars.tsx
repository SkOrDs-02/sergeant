import { memo, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@shared/lib/ui/cn";
import { Money } from "@shared/components/ui/Money";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { messages } from "@shared/i18n/uk";
import { formatNumberUk } from "@sergeant/shared";
import { stripLeadingEmoji } from "../txRowHelpers";

const t = finykPagesMessages.analysis;

/**
 * Витрати рядками від більшої до меншої: сума, різниця словами і смуга, на
 * якій риска позначає минулий період. Один колір на всі смуги: рядок
 * називає підпис, а не відтінок.
 */
interface CategorySlice {
  categoryId: string;
  label: string;
  spent: number;
}

interface CategoryBarsProps {
  data?: readonly CategorySlice[];
  /** Минулий період (`prevMinor` у копійках): риска на смузі й різниця. */
  previous?: readonly { categoryId: string; prevMinor: number }[] | undefined;
  className?: string;
  /** Дрил-даун у список операцій, звужений категорією. */
  onSelectCategory?: (categoryId: string, expanded?: boolean) => void;
  /** Повернення з операцій у той самий зріз Аналізу. */
  restoreCategoryId?: string | undefined;
  restoreExpanded?: boolean | undefined;
  /** «Приховати суми» (PR-F3): суми маскуються, смуги лишаються. */
  showBalance?: boolean;
  /** Підпис кнопки повного списку: «Усі 8 категорій». */
  allLabel?: string | undefined;
}

const TOP_N = 6;

function changeLabel(spent: number, prev: number): string {
  if (prev <= 0) return t.rowNew;
  const diff = Math.round(spent) - Math.round(prev);
  if (diff === 0) return t.rowSame;
  return (diff < 0 ? t.rowLess : t.rowMore).replace(
    "{amount}",
    formatNumberUk(Math.abs(diff)),
  );
}

function CategoryBarsComponent({
  data = [],
  previous,
  className,
  onSelectCategory,
  restoreCategoryId,
  restoreExpanded,
  showBalance = true,
  allLabel,
}: CategoryBarsProps) {
  const [showAll, setShowAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const restored = useRef<string | undefined>(undefined);
  const focusNew = useRef(false);
  // `spent` у гривнях, `prevMinor` у копійках. Під маскою не показуємо
  // й не використовуємо для масштабу приховане порівняння.
  const prevBy = new Map(
    showBalance
      ? previous?.map((r) => [r.categoryId, r.prevMinor / 100])
      : undefined,
  );
  const compared = prevBy.size > 0;
  const sorted = [...data].sort((a, b) => b.spent - a.spent);
  const restoreIndex = restoreCategoryId
    ? sorted.findIndex((row) => row.categoryId === restoreCategoryId)
    : -1;

  const hasOverflow = sorted.length > TOP_N;
  const rows = showAll ? sorted : sorted.slice(0, TOP_N);
  // Повна шкала до і після «Усі категорії», навіть якщо найбільше
  // минулого періоду витратили в категорії нижче першої шістки.
  const max = sorted.reduce(
    (largest, r) => Math.max(largest, r.spent, prevBy.get(r.categoryId) ?? 0),
    0,
  );

  useLayoutEffect(() => {
    const ul = list.current;
    if (!ul || !onSelectCategory) return;
    const returning =
      restoreIndex >= 0 && restored.current !== restoreCategoryId;
    if (!returning && !focusNew.current) return;
    if (
      returning &&
      hasOverflow &&
      !showAll &&
      (restoreExpanded || restoreIndex >= TOP_N)
    ) {
      setShowAll(true);
      return;
    }
    const target =
      ul.children[returning ? restoreIndex : TOP_N]?.querySelector("button");
    focusNew.current = false;
    if (!target) return;
    restored.current = restoreCategoryId;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "center" });
  }, [
    hasOverflow,
    max,
    onSelectCategory,
    restoreCategoryId,
    restoreExpanded,
    restoreIndex,
    showAll,
  ]);

  if (max <= 0) return null;

  return (
    <div className={cn("w-full", className)}>
      <ul ref={list} className="divide-y divide-line">
        {rows.map((row) => {
          const prev = prevBy.get(row.categoryId) ?? 0;
          const Root = onSelectCategory ? "button" : "div";
          return (
            <li key={row.categoryId}>
              <Root
                {...(onSelectCategory
                  ? {
                      type: "button" as const,
                      onClick: () =>
                        showAll && hasOverflow
                          ? onSelectCategory(row.categoryId, true)
                          : onSelectCategory(row.categoryId),
                    }
                  : {})}
                className={cn(
                  "block w-full py-2.5 text-left",
                  onSelectCategory && "focus-ring",
                )}
              >
                <span className="flex flex-wrap items-baseline justify-between gap-x-2.5">
                  <span className="max-w-full flex-auto text-style-body font-semibold text-text [overflow-wrap:anywhere]">
                    {stripLeadingEmoji(row.label)}
                  </span>
                  <span className="ml-auto flex max-w-full flex-wrap items-baseline justify-end gap-x-2.5">
                    {compared && (
                      <span className="max-w-full text-style-caption text-muted tabular-nums [overflow-wrap:anywhere]">
                        {changeLabel(row.spent, prev)}
                      </span>
                    )}
                    <span className="max-w-full text-style-body font-semibold tabular-nums text-text [overflow-wrap:anywhere]">
                      {showBalance ? (
                        <Money
                          amount={row.spent}
                          tone="inherit"
                          className="whitespace-normal"
                        />
                      ) : (
                        "••••"
                      )}
                    </span>
                  </span>
                </span>
                {/* Риска нижче aria-hidden: для скрінрідера минулий період
                    названо словами. */}
                {prev > 0 && (
                  <span className="sr-only">
                    {messages.finyk.analyticsPage.previousPeriodSr}{" "}
                    <Money amount={prev} />
                  </span>
                )}
                <span
                  aria-hidden
                  className="relative mt-2 block h-1.5 rounded-[3px] bg-line"
                >
                  <span
                    className="absolute inset-y-0 left-0 rounded-[3px] bg-finyk"
                    style={{ width: `${(row.spent / max) * 100}%` }}
                  />
                  {prev > 0 && (
                    <span
                      data-testid="category-bar-tick"
                      className="absolute -inset-y-[3px] w-0.5 -translate-x-full bg-text"
                      style={{ left: `${(prev / max) * 100}%` }}
                    />
                  )}
                </span>
              </Root>
            </li>
          );
        })}
      </ul>
      {hasOverflow && (
        <Button
          variant="text"
          onClick={(event) => {
            restored.current = restoreCategoryId;
            focusNew.current =
              !showAll && event.detail === 0 && Boolean(onSelectCategory);
            setShowAll(!showAll);
          }}
          aria-expanded={showAll}
          data-testid="finyk-analytics-bars-toggle"
          className="mt-1 -ml-2"
        >
          {showAll
            ? "Показати менше"
            : (allLabel ?? `Показати всі (${sorted.length})`)}
          <Icon
            name={showAll ? "chevron-up" : "chevron-down"}
            size="sm"
            aria-hidden
          />
        </Button>
      )}
    </div>
  );
}

export const CategoryBars = memo(CategoryBarsComponent);
