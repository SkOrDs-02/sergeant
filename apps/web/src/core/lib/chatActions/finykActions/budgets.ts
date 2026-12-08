// Chat-action executors run outside React. Стан читається з SQLite warm
// cache (`warmFinykCache`), а не з kv — див. warmCache.ts (data-08).
import { finykChatWrite } from "./dualWriteBridge";
import { FINYK_COLD_CACHE_MESSAGE, warmFinykCache } from "./warmCache";
import { resolveExpenseCategoryMeta } from "../../../../modules/finyk/utils";
import {
  finykCategoryExists,
  normalizeFinykId,
  unknownCategoryMessage,
} from "./entityLookup";
import { validatePositiveAmount } from "./amountValidation";
import {
  findLimitCategoryOverlaps,
  isGoalArchived,
  sumGoalContributions,
} from "@sergeant/finyk-domain/domain/budget";
import {
  formatNumberUk,
  generatePrefixedId,
  toKyivISODate,
} from "@sergeant/shared";
import type {
  SetBudgetLimitAction,
  SetMonthlyPlanAction,
  UpdateBudgetAction,
  Budget,
  BudgetLimit,
  BudgetGoal,
  GoalContribution,
  MonthlyPlan,
  ChatActionResult,
} from "../types";

// Ціль накопичення більше не має редагованого числа «Відкладено» —
// AI-екшн `update_budget(scope: "goal")` приймає `saved_amount` як абсолютну
// суму «вже накопичено» (контракт тулу не змінено). Для НОВОЇ цілі це один
// запис логу; для наявної лог ДОПИСУЄТЬСЯ різницею (logic-03, рішення
// власника 2026-10-23), як ручний внесок в UI, а не замінюється.
function buildAiContribution(saved: number): GoalContribution[] {
  if (saved <= 0) return [];
  return [
    {
      id: generatePrefixedId("contrib"),
      amountUah: saved,

      date: toKyivISODate(new Date()),
      note: "Через Сержанта",
    },
  ];
}

/**
 * Ліміт «рівно на одну категорію». Комбо-ліміт («Їжа + Кафе») несе
 * `categoryIds` з 2+ елементів і лише ПЕРШУ категорію в `categoryId`, тож
 * збіг за `categoryId` перезаписував би комбо як одно-категорійний (канон
 * finyk §4: перетин дозволений, дубль лише для точно такого набору).
 */
function findSingleCategoryLimitIdx(
  budgets: readonly Budget[],
  categoryId: string,
): number {
  return budgets.findIndex(
    (b) =>
      b.type === "limit" &&
      b.categoryId === categoryId &&
      ((b as BudgetLimit).categoryIds?.length ?? 0) <= 1,
  );
}

/** Новий одно-категорійний ліміт у тій самій формі, що створює UI. */
function newSingleCategoryLimit(
  categoryId: string,
  limit: number,
  period: "month" | "week" | "one_time",
): BudgetLimit {
  return {
    id: generatePrefixedId("b"),
    type: "limit",
    categoryId,
    categoryIds: [categoryId],
    categoryTaxonomyVersion: 2,
    limit,
    period,
    createdAt: new Date().toISOString(),
  };
}

/** Примітка, якщо категорія вже входить у ІНШИЙ (комбо) ліміт. */
function overlapNote(
  budgets: readonly Budget[],
  categoryId: string,
  selfId: string,
): string {
  const others = findLimitCategoryOverlaps([categoryId], budgets as never, {
    excludeBudgetId: selfId,
  });
  return others.length > 0
    ? ". Ця категорія входить ще й в інший ліміт: витрати рахуються в обох"
    : "";
}

export function setBudgetLimit(action: SetBudgetLimitAction): ChatActionResult {
  const { limit, period = "month" } = action.input;
  const categoryId = normalizeFinykId(action.input.category_id);
  if (!finykCategoryExists(categoryId))
    return unknownCategoryMessage(categoryId);
  const limitCheck = validatePositiveAmount(limit, "limit");
  if (!limitCheck.ok) return limitCheck.message;
  const limitN = limitCheck.value;
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  // B39: reversible overwrite (canon §8 / founder decision). `cache.budgets`
  // лишається недоторканим знімком (undo), мутації йдуть у глибокій копії.
  const prevBudgets = cache.budgets as Budget[];
  const budgets = structuredClone(prevBudgets);
  const idx = findSingleCategoryLimitIdx(budgets, categoryId);
  let selfId: string;
  if (idx >= 0) {
    (budgets[idx] as BudgetLimit).limit = limitN;
    (budgets[idx] as BudgetLimit).period = period;
    if (period === "one_time" && !(budgets[idx] as BudgetLimit).createdAt) {
      (budgets[idx] as BudgetLimit).createdAt = new Date().toISOString();
    }
    selfId = (budgets[idx] as BudgetLimit).id;
  } else {
    const created = newSingleCategoryLimit(categoryId, limitN, period);
    budgets.push(created);
    selfId = created.id;
  }
  void finykChatWrite("finyk_budgets", budgets);
  const cat = resolveExpenseCategoryMeta(categoryId, cache.customCategories);
  const periodLabel =
    period === "week"
      ? "на тиждень"
      : period === "one_time"
        ? "одноразово"
        : "на місяць";
  const result = `Ліміт ${cat?.label || categoryId} встановлено: ${formatNumberUk(limitN)}\u202F₴ ${periodLabel}${overlapNote(budgets, categoryId, selfId)}`;
  return {
    result,
    undo: () => void finykChatWrite("finyk_budgets", prevBudgets),
  };
}

export function setMonthlyPlan(action: SetMonthlyPlanAction): ChatActionResult {
  const { income, expense, savings } = action.input;
  // Each field is optional — a call may only touch one of the three — but
  // whichever ARE provided must survive the same finite/positive/ceiling
  // guard as everything else, not a bare `String(x)` of whatever the model
  // sent (previously NaN/negative/"1e12" all landed verbatim).
  const fields: ReadonlyArray<
    readonly [key: keyof MonthlyPlan, raw: typeof income, label: string]
  > = [
    ["income", income, "income"],
    ["expense", expense, "expense"],
    ["savings", savings, "savings"],
  ];
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  // data-08: база — канонічний план із SQLite (там його пише UI, у т.ч. з
  // іншого пристрою), а не порожній kv: інакше частковий виклик стирав решту
  // полів, а undo — увесь план.
  // B39: reversible overwrite — знімок попереднього плану беремо звідти ж;
  // `undo` пише його назад дослівно.
  const prevPlan: MonthlyPlan = structuredClone(
    (cache.monthlyPlan ?? {}) as MonthlyPlan,
  );
  const next: MonthlyPlan = { ...prevPlan };
  for (const [key, raw, label] of fields) {
    if (raw == null || raw === "") continue;
    const check = validatePositiveAmount(raw, label);
    if (!check.ok) return check.message;
    next[key] = String(check.value);
  }
  void finykChatWrite("finyk_monthly_plan", next);
  const fmtField = (v: string | undefined): string => {
    if (v === undefined) return "—";
    const n = Number(v);
    return Number.isFinite(n) ? formatNumberUk(n) : v;
  };
  const result = `План місяця оновлено: дохід ${fmtField(next.income)} / витрати ${fmtField(next.expense)} / заощадження ${fmtField(next.savings)}\u202F₴/міс`;
  return {
    result,
    undo: () => void finykChatWrite("finyk_monthly_plan", prevPlan),
  };
}

export function updateBudget(action: UpdateBudgetAction): ChatActionResult {
  const input = action.input;
  const scope = input.scope;
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  // B39: reversible overwrite — `cache.budgets` лишається недоторканим
  // знімком, обидві гілки мутують глибоку копію.
  const prevBudgets = cache.budgets as Budget[];
  const budgets = structuredClone(prevBudgets);
  if (scope === "limit") {
    const categoryId = normalizeFinykId(input.category_id);
    if (!categoryId) return "Для scope='limit' потрібен category_id.";
    const limitCheck = validatePositiveAmount(input.limit, "limit");
    if (!limitCheck.ok) return limitCheck.message;
    const limitN = limitCheck.value;
    if (!finykCategoryExists(categoryId))
      return unknownCategoryMessage(categoryId);
    const idx = findSingleCategoryLimitIdx(budgets, categoryId);
    let selfId: string;
    if (idx >= 0) {
      (budgets[idx] as BudgetLimit).limit = limitN;
      selfId = (budgets[idx] as BudgetLimit).id;
    } else {
      // Новий ліміт: з періодом і `createdAt`, як з форми (раніше без них).
      const created = newSingleCategoryLimit(categoryId, limitN, "month");
      budgets.push(created);
      selfId = created.id;
    }
    void finykChatWrite("finyk_budgets", budgets);
    const cat = resolveExpenseCategoryMeta(categoryId, cache.customCategories);
    const result = `Ліміт ${cat?.label || categoryId} оновлено: ${formatNumberUk(limitN)}\u202F₴${overlapNote(budgets, categoryId, selfId)}`;
    return {
      result,
      undo: () => void finykChatWrite("finyk_budgets", prevBudgets),
    };
  }
  if (scope === "goal") {
    const goalName = String(input.name || "").trim();
    if (!goalName) return "Для scope='goal' потрібне name.";
    const targetCheck = validatePositiveAmount(
      input.target_amount,
      "target_amount",
    );
    if (!targetCheck.ok) return targetCheck.message;
    const target = targetCheck.value;
    const savedProvided =
      input.saved_amount != null && Number.isFinite(Number(input.saved_amount));
    const saved = savedProvided ? Number(input.saved_amount) : 0;
    let savedTotal = saved;
    const idx = budgets.findIndex(
      (b) =>
        b.type === "goal" &&
        (b as BudgetGoal).name.trim().toLowerCase() === goalName.toLowerCase(),
    );
    if (idx >= 0 && isGoalArchived(budgets[idx])) {
      // Архівну ціль не поповнюємо мовчки й не дублюємо новою.
      return `Ціль "${goalName}" в архіві: поповнити її не можна. Повернути з архіву можна у Фініку.`;
    }
    if (idx >= 0) {
      // Як UI-внесок: легасі `savedAmount` спершу стає першим записом логу
      // (так само, як `migrateGoalSavedAmountToContribution` у домені).
      const g = budgets[idx] as BudgetGoal;
      const legacy = g.savedAmount ?? 0;
      if (!g.contributions?.length && legacy > 0) {
        g.contributions = [
          {
            id: `mig_${g.id}`,
            amountUah: legacy,
            date: toKyivISODate(new Date()),
            note: "Початковий залишок",
          },
        ];
      }
      g.targetAmount = target;
      g.name = goalName;
      const current = sumGoalContributions(g.contributions);
      if (savedProvided && saved > current) {
        g.contributions = [
          ...(g.contributions ?? []),
          ...buildAiContribution(saved - current),
        ];
      }
      savedTotal = sumGoalContributions(g.contributions);
    } else {
      budgets.push({
        id: generatePrefixedId("b"),
        type: "goal",
        name: goalName,
        targetAmount: target,
        savedAmount: 0,
        contributions: buildAiContribution(saved),
      });
    }
    void finykChatWrite("finyk_budgets", budgets);
    const result =
      idx >= 0 && !savedProvided
        ? `Ціль "${goalName}" оновлено: ціль ${formatNumberUk(target)}\u202F₴, накопичене не змінено`
        : idx >= 0 && saved < savedTotal
          ? `Ціль "${goalName}" оновлено: ціль ${formatNumberUk(target)}\u202F₴. Накопичено ${formatNumberUk(savedTotal)}\u202F₴, це більше за вказані ${formatNumberUk(saved)}\u202F₴: записи історії не видаляв, прибрати зайве можна у Фініку`
          : `Ціль "${goalName}" оновлено: ${formatNumberUk(savedTotal)}/${formatNumberUk(target)}\u202F₴`;
    return {
      result,
      undo: () => void finykChatWrite("finyk_budgets", prevBudgets),
    };
  }
  return "Невідомий scope для update_budget (очікую 'limit' або 'goal').";
}
