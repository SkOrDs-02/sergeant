import { memo } from "react";
import { cn } from "@shared/lib/ui/cn";

import { messages } from "@shared/i18n/uk";

import { stripLeadingEmoji } from "../../components/txRowHelpers";
import { resolveExpenseCategoryMeta } from "../../utils";
import {
  formatLimitBudgetLabel,
  formatLimitUsedLabel,
  type LimitUsageEntry,
} from "@sergeant/finyk-domain/domain/budget";
import type { CustomCategoryInput } from "@sergeant/finyk-domain/constants";

interface BudgetAlertsListProps {
  /**
   * Готовий стан лімітів-алертів з `useOverviewData.budgetAlerts`
   * (`calcLimitUsages`: вікно періоду, кошики категорій, `pctRaw`/`overLimit`).
   * Тут нічого не рахується, лише рендер.
   */
  budgetAlerts: readonly LimitUsageEntry[];
  customCategories?: readonly CustomCategoryInput[];
  onOpenLimit: (categoryId: string) => void;
}

/**
 * Список плашок-алертів ліміту бюджету за єдиною шкалою: попередження від
 * 80%, перевищення від 100% (`LIMIT_THRESHOLDS`, PR-F8, 2026-11-18).
 * Overview уже порахував і відфільтрував `budgetAlerts` (одне джерело стану
 * ліміту, як на Плануванні й у хабі); тут лише рендер.
 */
const BudgetAlertsListImpl = function BudgetAlertsList({
  budgetAlerts,
  customCategories,
  onOpenLimit,
}: BudgetAlertsListProps) {
  if (budgetAlerts.length === 0) return null;

  return (
    <div className="space-y-1.5">
      {budgetAlerts.map((usage) => {
        const b = usage.budget;
        const pct = usage.pctRounded;
        const over = usage.overLimit;
        // Вбудовані підписи чисті від емодзі з 2026-08-21; зріз лишається
        // рівно для назви КАСТОМНОЇ категорії, яку набирає людина.
        const catLabel =
          formatLimitBudgetLabel(b, (id) => {
            const meta = resolveExpenseCategoryMeta(id, customCategories);
            return meta?.label ? stripLeadingEmoji(meta.label) : null;
          }) || b.categoryId;
        return (
          <button
            type="button"
            key={b.id}
            onClick={() => onOpenLimit(b.categoryId)}
            aria-label={`${catLabel}: ${formatLimitUsedLabel(usage.pctRaw)}. Відкрити ліміт у плануванні`}
            // Панель без рамки (redesign v3.2, позиція 06): небезпеку несе
            // лише текст праворуч, не червоний обвід картки.
            className="focus-ring w-full rounded-lg bg-panel px-4 py-3 flex items-center justify-between text-left motion-safe:transition-colors hover:bg-panelHi"
          >
            <span className="flex items-center gap-2 min-w-0">
              <span className="text-style-label truncate">{catLabel}</span>
            </span>
            <span
              className={cn(
                "text-style-label tabular-nums",
                over
                  ? "text-danger-strong dark:text-danger"
                  : "text-warning-strong dark:text-warning",
              )}
            >
              {over ? (
                formatLimitUsedLabel(usage.pctRaw)
              ) : (
                <>
                  {pct}% {messages.finyk.budgetNearLimit}
                </>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
};

export const BudgetAlertsList = memo(BudgetAlertsListImpl);
