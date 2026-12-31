import { memo, useState } from "react";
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
  onSelectCategory?: (categoryId: string) => void;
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
  showBalance = true,
  allLabel,
}: CategoryBarsProps) {
  const [showAll, setShowAll] = useState(false);
  // `spent` у гривнях, `prevMinor` у копійках.
  const prevBy = new Map(
    previous?.map((r) => [r.categoryId, r.prevMinor / 100]) ?? [],
  );
  const compared = prevBy.size > 0;
  const sorted = [...data].sort((a, b) => b.spent - a.spent);
  if (sorted.length === 0) return null;

  const hasOverflow = sorted.length > TOP_N;
  const rows = showAll ? sorted : sorted.slice(0, TOP_N);
  const max = Math.max(
    ...rows.map((r) => Math.max(r.spent, prevBy.get(r.categoryId) ?? 0)),
  );
  if (max <= 0) return null;

  return (
    <div className={cn("w-full", className)}>
      <ul className="divide-y divide-line">
        {rows.map((row) => {
          const prev = prevBy.get(row.categoryId) ?? 0;
          const Root = onSelectCategory ? "button" : "div";
          return (
            <li key={row.categoryId}>
              <Root
                {...(onSelectCategory
                  ? {
                      type: "button" as const,
                      onClick: () => onSelectCategory(row.categoryId),
                    }
                  : {})}
                className={cn(
                  "block w-full py-2.5 text-left",
                  onSelectCategory && "focus-ring",
                )}
              >
                <span className="flex flex-wrap items-baseline justify-end gap-x-2.5">
                  <span className="min-w-0 flex-1 truncate text-style-body font-semibold text-text">
                    {stripLeadingEmoji(row.label)}
                  </span>
                  {compared && showBalance && (
                    <span className="shrink-0 text-style-caption text-muted tabular-nums">
                      {changeLabel(row.spent, prev)}
                    </span>
                  )}
                  <span className="shrink-0 text-style-body font-semibold tabular-nums text-text">
                    {showBalance ? (
                      <Money amount={row.spent} tone="inherit" />
                    ) : (
                      "••••"
                    )}
                  </span>
                </span>
                {/* Риска нижче aria-hidden: для скрінрідера минулий період
                    названо словами. */}
                {prev > 0 && showBalance && (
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
          onClick={() => setShowAll((v) => !v)}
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
