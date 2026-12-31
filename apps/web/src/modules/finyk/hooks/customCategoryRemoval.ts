/**
 * Last validated: 2026-10-23
 * Status: Active
 *
 * Знімок і відкат видалення власної категорії (аудит 2026-10-01, `data-25`;
 * рішення власника 2026-10-23: тост «Скасувати», витрати йдуть в «Інше»).
 *
 * Видалення зачіпає п'ять слотів (категорії, ліміти, мітки операцій, спліти,
 * ручні витрати). Знімок збирається ДО запису з поточних значень слотів, а
 * відкат повертає кожен слот через ті самі сетери, що й видалення, тож обидва
 * напрямки доїжджають на інші пристрої звичайним шляхом запису (dual-write →
 * оп-лог), без окремого каналу.
 */
import { parseRefundCategory } from "@sergeant/finyk-domain/lib/refundCredits";
import type { Budget, LimitBudget } from "@sergeant/finyk-domain/domain/types";
import {
  limitBudgetCategoryIds,
  normalizeLimitBudget,
} from "@sergeant/finyk-domain/domain/budget";
import type {
  CustomCategory,
  ManualExpense,
  TxCategoriesMap,
  TxSplit,
  TxSplitsMap,
} from "./useStorage.types";

export interface CustomCategoryRemoval {
  category: CustomCategory;
  /** Позиція в списку: щоб відкат повернув категорію на місце. */
  index: number;
  /** Id дефолтної категорії напряму, куди перейшли витрати. */
  reassignedTo: string;
  /** Ліміти до видалення, що містили категорію (оригінальні обʼєкти). */
  budgets: Budget[];
  /** Мітки операцій, що вказували на категорію. */
  txCategoryIds: string[];
  /** Операції з маркером повернення (`refund:<id>`) за цією категорією. */
  refundMarkerTxIds?: string[];
  /** Спліти до видалення, у яких була категорія. */
  splits: Record<string, TxSplit[]>;
  /** Ручні витрати, що мали цю категорію. */
  manualExpenseIds: string[];
}

/** «Інше» відповідного напряму (рішення 2026-10-23). */
export function defaultCategoryFor(category: CustomCategory): string {
  return category.kind === "income" ? "other-income" : "other";
}

function limitWithoutCategory(
  budget: LimitBudget,
  id: string,
): LimitBudget | null {
  const before = limitBudgetCategoryIds(budget);
  const remaining = before.filter((categoryId) => categoryId !== id);
  if (remaining.length === before.length) return budget;
  return remaining.length > 0
    ? normalizeLimitBudget({ ...budget, categoryIds: remaining })
    : null;
}

export function removeCategoryFromBudgets(
  budgets: Budget[],
  id: string,
): Budget[] {
  return budgets.flatMap((budget): Budget[] => {
    if (budget.type !== "limit") return [budget];
    const remaining = limitWithoutCategory(budget, id);
    return remaining ? [remaining] : [];
  });
}

export function planCustomCategoryRemoval(input: {
  id: string;
  categories: readonly CustomCategory[];
  budgets: readonly Budget[];
  txCategories: TxCategoriesMap;
  txSplits: TxSplitsMap;
  manualExpenses: readonly ManualExpense[];
}): CustomCategoryRemoval | null {
  const index = input.categories.findIndex((c) => c.id === input.id);
  const category = input.categories[index];
  if (!category) return null;
  const splits: Record<string, TxSplit[]> = {};
  for (const [txId, list] of Object.entries(input.txSplits)) {
    if (Array.isArray(list) && list.some((s) => s.categoryId === input.id)) {
      splits[txId] = list;
    }
  }
  return {
    category,
    index,
    reassignedTo: defaultCategoryFor(category),
    budgets: input.budgets.filter(
      (b) => b.type === "limit" && limitBudgetCategoryIds(b).includes(input.id),
    ),
    txCategoryIds: Object.keys(input.txCategories).filter(
      (k) => input.txCategories[k] === input.id,
    ),
    refundMarkerTxIds: Object.keys(input.txCategories).filter(
      (k) => parseRefundCategory(input.txCategories[k]) === input.id,
    ),
    splits,
    manualExpenseIds: input.manualExpenses
      .filter((e) => e.category === input.id)
      .map((e) => e.id),
  };
}

/** Скільки витрат і лімітів зачепило видалення (для тексту тоста). */
export function removalExpensesCount(r: CustomCategoryRemoval): number {
  return (
    r.manualExpenseIds.length +
    r.txCategoryIds.length +
    Object.keys(r.splits).length
  );
}

/** Повернути категорію на місце (без дублю, якщо вона вже є). */
export function restoreCategoryList(
  prev: CustomCategory[],
  r: CustomCategoryRemoval,
): CustomCategory[] {
  if (prev.some((c) => c.id === r.category.id)) return prev;
  const next = [...prev];
  next.splice(Math.min(r.index, next.length), 0, r.category);
  return next;
}

function reassignSplitCategory(
  splits: readonly TxSplit[],
  id: string,
  target: string,
): TxSplit[] | undefined {
  const next = splits.map((part) =>
    part.categoryId === id ? { ...part, categoryId: target } : part,
  );
  return next.filter((part) => part.categoryId && Number(part.amount) > 0)
    .length >= 2
    ? next
    : undefined;
}

export function removeCategoryFromSplits(
  prev: TxSplitsMap,
  { category, reassignedTo }: CustomCategoryRemoval,
): TxSplitsMap {
  const next = { ...prev };
  for (const [txId, parts] of Object.entries(prev)) {
    if (
      !Array.isArray(parts) ||
      !parts.some((p) => p.categoryId === category.id)
    )
      continue;
    const reassigned = reassignSplitCategory(parts, category.id, reassignedTo);
    if (reassigned) next[txId] = reassigned;
    else delete next[txId];
  }
  return next;
}

/** Відкат змінює лише розбивки, які досі збігаються з результатом видалення. */
export function restoreCategorySplits(
  prev: TxSplitsMap,
  { category, reassignedTo, splits }: CustomCategoryRemoval,
): TxSplitsMap {
  const next = { ...prev };
  for (const [txId, before] of Object.entries(splits)) {
    const expected = reassignSplitCategory(before, category.id, reassignedTo);
    const current = prev[txId];
    if (
      current === expected ||
      (current &&
        expected &&
        current.length === expected.length &&
        expected.every(
          (part, i) =>
            part.categoryId === current[i]?.categoryId &&
            part.amount === current[i]?.amount,
        ))
    ) {
      next[txId] = before;
    }
  }
  return next;
}

export function restoreBudgetList(
  prev: Budget[],
  r: CustomCategoryRemoval,
): Budget[] {
  const byId = new Map(r.budgets.map((b) => [b.id, b]));
  const id = r.category.id;
  const out = prev.map((current) => {
    const before = byId.get(current.id);
    if (before?.type !== "limit" || current.type !== "limit") return current;
    const afterRemoval = limitWithoutCategory(before, id);
    if (!afterRemoval) return current;
    const expected = limitBudgetCategoryIds(afterRemoval);
    const currentIds = limitBudgetCategoryIds(current);
    if (
      expected.length !== currentIds.length ||
      expected.some((categoryId, index) => categoryId !== currentIds[index])
    )
      return current;

    // Скасовуємо тільки зміну категорій і службову підстановку періоду.
    const next = { ...current, categoryId: before.categoryId };
    if (current.categoryTaxonomyVersion !== before.categoryTaxonomyVersion) {
      next.categoryIds = limitBudgetCategoryIds(before);
      next.categoryId = next.categoryIds[0] ?? before.categoryId;
    } else if (before.categoryIds) next.categoryIds = before.categoryIds;
    else delete next.categoryIds;
    if (before.period === undefined && current.period === afterRemoval.period) {
      delete next.period;
    }
    return next;
  });
  const present = new Set(prev.map((b) => b.id));
  for (const b of r.budgets) {
    if (
      b.type === "limit" &&
      !present.has(b.id) &&
      !limitWithoutCategory(b, id)
    )
      out.push(b);
  }
  return out;
}
