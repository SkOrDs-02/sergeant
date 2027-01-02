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
import type { Budget } from "@sergeant/finyk-domain/domain/types";
import {
  limitBudgetCategoryIds,
  normalizeLimitBudget,
} from "@sergeant/finyk-domain/domain/budget";
import { stableStringify } from "@sergeant/finyk-domain/domain/prefsDelta";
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

export function reassignCategorySplit(
  splits: TxSplit[],
  removedId: string,
  target: string,
): TxSplit[] | undefined {
  const next = splits.map((part) =>
    part.categoryId === removedId ? { ...part, categoryId: target } : part,
  );
  return next.filter((part) => part.categoryId && part.amount > 0).length >= 2
    ? next
    : undefined;
}

export function restoreCategorySplits(
  current: TxSplitsMap,
  removal: CustomCategoryRemoval,
): TxSplitsMap {
  const restored = { ...current };
  for (const [txId, original] of Object.entries(removal.splits)) {
    const expected = reassignCategorySplit(
      original,
      removal.category.id,
      removal.reassignedTo,
    );
    const live = current[txId];
    const unchanged =
      expected === undefined
        ? live === undefined
        : live?.length === expected.length &&
          live.every(
            (part, i) =>
              part.categoryId === expected[i]?.categoryId &&
              part.amount === expected[i]?.amount,
          );
    if (unchanged) restored[txId] = original;
  }
  return restored;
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

/** Комбінований ліміт лишається, поки в ньому є інші категорії. */
export function removeCategoryFromBudget(
  budget: Budget,
  categoryId: string,
): Budget | undefined {
  if (budget.type !== "limit") return budget;
  const currentIds = limitBudgetCategoryIds(budget);
  if (!currentIds.includes(categoryId)) return budget;
  const categoryIds = currentIds.filter((id) => id !== categoryId);
  if (categoryIds.length === 0) return undefined;
  return normalizeLimitBudget({ ...budget, categoryIds });
}

/** Повернути стан ліміту, якщо його не змінили після видалення категорії. */
export function restoreBudgetList(
  prev: Budget[],
  r: CustomCategoryRemoval,
): Budget[] {
  const originalById = new Map(r.budgets.map((budget) => [budget.id, budget]));
  const out = prev.map((current) => {
    const original = originalById.get(current.id);
    if (!original) return current;
    originalById.delete(current.id);
    const expected = removeCategoryFromBudget(original, r.category.id);
    return expected && stableStringify(current) === stableStringify(expected)
      ? original
      : current;
  });
  for (const original of originalById.values()) {
    if (removeCategoryFromBudget(original, r.category.id) === undefined) {
      out.push(original);
    }
  }
  return out;
}
