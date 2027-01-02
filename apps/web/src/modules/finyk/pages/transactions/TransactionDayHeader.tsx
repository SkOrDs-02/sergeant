/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import {
  formatStickyDayLabel,
  type computeDaySummary,
} from "./transactionsLib";
import { MaskedAmount } from "@shared/components/ui/MaskedAmount";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n/uk";

export interface TransactionDayHeaderProps {
  dayKey: string;
  collapsed: boolean;
  summary: ReturnType<typeof computeDaySummary>;
  showTotal: boolean;
  /**
   * Blur the day total behind the #9 privacy mask. The header itself is a
   * collapse-toggle button, so the total uses the static (non-interactive)
   * MaskedAmount variant to avoid nesting buttons.
   */
  masked?: boolean;
  onToggle: (key: string) => void;
}

/**
 * Sticky group header rendered by `GroupedVirtuoso` for every day in
 * the transaction list.
 *
 * Tap toggles the day's collapse state. The label uses the locale-aware
 * "Сьогодні / Вчора / 12 квіт" formatter so today/yesterday read more
 * naturally than a raw date.
 */
export function TransactionDayHeader({
  dayKey,
  collapsed,
  summary,
  showTotal,
  masked = false,
  onToggle,
}: TransactionDayHeaderProps) {
  const label = formatStickyDayLabel(dayKey);
  return (
    <button
      type="button"
      onClick={() => onToggle(dayKey)}
      aria-expanded={!collapsed}
      className="flex min-h-[50px] w-full flex-wrap items-center justify-between gap-x-2 text-left text-style-body font-semibold text-text focus-ring"
    >
      <span className="flex min-w-0 grow items-center gap-3">
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
          className="shrink-0 text-muted motion-safe:transition-transform motion-safe:duration-fast"
          style={{
            transform: collapsed ? "rotate(-90deg)" : "rotate(0deg)",
          }}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
        <span className="min-w-0 hyphens-auto wrap-anywhere first-letter:uppercase">
          {label}
        </span>
        <span className="shrink-0 text-style-label font-medium text-muted tabular-nums">
          {summary.count}
        </span>
      </span>
      {showTotal && (
        <span className="ml-auto shrink-0 tabular-nums">
          {/* `signed` дає `+` для додатних — знак несе сама сума, тож
              префікс у розмітці не дублюємо (анти-слоп П4). */}
          <MaskedAmount
            masked={masked}
            interactive={false}
            label={messages.finyk.daySummaryLabel}
          >
            <Money
              amount={summary.total / 100}
              signed
              kopecks={summary.total % 100 !== 0}
              tone="inherit"
            />
          </MaskedAmount>
        </span>
      )}
      {/* WCAG 2.5.3: доступна назва = видимий текст; стан несуть шеврон і
          aria-expanded, без прихованого тексту. */}
    </button>
  );
}
