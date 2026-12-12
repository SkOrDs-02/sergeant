/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Точний дублікат ліміту = той самий набір категорій І той самий період
 * (канон finyk.md § 4: «блокується тільки точний дублікат набору»; тижневий і
 * місячний ліміт на ту саму категорію - різні ліміти, їх перекриття лише
 * попереджає). Порівняння набору живе в `@sergeant/finyk-domain`
 * (`isSameLimitCategorySet`, пакет не чіпаємо), період додаємо тут, у вебі.
 */
import {
  isSameLimitCategorySet,
  limitBudgetCategoryIds,
} from "@sergeant/finyk-domain/domain/budget";
import type { Budget } from "@sergeant/finyk-domain/domain/types";

/** Період наявного ліміту; без поля - місяць (як у решті модуля). */
export function limitPeriodOf(budget: Budget): string {
  return budget.type === "limit" ? (budget.period ?? "month") : "month";
}

export function isExactLimitDuplicate(
  existing: Budget,
  categoryIds: readonly string[],
  period: string,
): boolean {
  return (
    existing.type === "limit" &&
    isSameLimitCategorySet(limitBudgetCategoryIds(existing), categoryIds) &&
    limitPeriodOf(existing) === period
  );
}
