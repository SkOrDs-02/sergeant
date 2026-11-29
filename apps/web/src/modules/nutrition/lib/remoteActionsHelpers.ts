/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чисті помічники `useNutritionRemoteActions` — винесені, щоб хук не
 * перетнув стелю `max-lines: 600` (Hard Rule #18).
 */
import {
  generatePrefixedId,
  pantryModeAvailabilityError,
} from "@sergeant/shared";
import { stripPlacement } from "@sergeant/nutrition-domain";
import type {
  NutritionDayMeal,
  NutritionDayPlan as ApiNutritionDayPlan,
  NutritionMealType,
  NutritionShoppingCategory,
} from "@shared/api";

import type { PantryItem } from "./pantryTextParser";
import type { NutritionDayPlan as UiNutritionDayPlan } from "../hooks/useNutritionUiState";
import {
  migrateShoppingListCategories,
  type ShoppingCategory,
} from "./shoppingListStorage";

export type PantryMode = "prefer" | "only" | "ignore";

/**
 * Payload the `setDayPlan` updater receives on a partial regeneration —
 * we fold the new plan into the previous one per meal type, so typing
 * `prev` strictly keeps the reducer honest about which fields exist.
 */
type DayPlanWithMeals = Omit<UiNutritionDayPlan, "meals"> & {
  meals?: NutritionDayMeal[];
};

/**
 * Комора для тіла запиту. При `ignore` шлемо порожній список навмисно:
 * інструкція «не враховуй комору» поруч зі списком продуктів — слабкий
 * важіль, модель усе одно тягне страви зі списку. Не показати списку —
 * надійніше, ніж попросити його не використовувати.
 */
export function pantryPayload(
  items: PantryItem[],
  mode: PantryMode,
  limit: number,
): PantryItem[] {
  return mode === "ignore" ? [] : stripPlacement(items.slice(0, limit));
}

export function assertPantryModeAvailable(
  items: PantryItem[],
  mode: PantryMode,
): void {
  const error = pantryModeAvailabilityError(items, mode);
  if (error) throw new Error(error);
}

/**
 * UX-1 (аудит 2026-09-01): повідомлення несе причину (режим комори), а не
 * узагальнює до одного тексту на всі випадки — `[Що сталося.] [Що зроби.]`.
 */
export function emptyDayPlanErrorMessage(mode: PantryMode): string {
  return mode === "only"
    ? "Сержант не зміг скласти план тільки з наявних продуктів. Додай ще позицій у комору або зміни режим комори."
    : "Сержант повернув порожній план харчування. Спробуй згенерувати ще раз.";
}

const MEAL_TYPE_LABELS: Record<string, string> = {
  breakfast: "Сніданок",
  lunch: "Обід",
  dinner: "Вечеря",
  snack: "Перекус",
};

export function mealTypeLabel(type: string): string {
  return MEAL_TYPE_LABELS[type] ?? "Прийом їжі";
}

/**
 * Часткова перегенерація, а модель не віддала страву потрібного типу:
 * попередня лишається, людина бачить причину (раніше страва мовчки зникала).
 */
export function missingRegeneratedMealMessage(type: string): string {
  return `Сержант не повернув нову страву для «${mealTypeLabel(type)}». Попередня лишилась, спробуй ще раз.`;
}

/** Coerce a possibly-numeric pref value to a number with a fallback. */
export function toNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Зливає відповідь AI з наявним планом. Часткова перегенерація замінює
 * страви типу `regenerateMealType` на тому ж місці й перераховує підсумки;
 * повна (або перша) генерація повертає відповідь як є.
 */
export function mergeDayPlan(
  prev: UiNutritionDayPlan | null,
  plan: ApiNutritionDayPlan,
  regenerateMealType: string | null | undefined,
  regenerateMealIndex?: number | null,
  regenerateMealName?: string | null,
): UiNutritionDayPlan {
  const prevWithMeals = prev as DayPlanWithMeals | null;
  if (
    regenerateMealType &&
    prevWithMeals?.meals &&
    prevWithMeals.meals.length > 0
  ) {
    const type = regenerateMealType as NutritionMealType;
    const newMeals: NutritionDayMeal[] = Array.isArray(plan.meals)
      ? (plan.meals as NutritionDayMeal[])
      : [];
    const fresh = newMeals.filter((m) => m.type === type);
    // Нової страви немає — план не чіпаємо (мутація кидає помилку раніше,
    // це страховка від застарілого стану).
    if (fresh.length === 0) return prev as UiNutritionDayPlan;
    const hasIndex =
      typeof regenerateMealIndex === "number" &&
      Number.isInteger(regenerateMealIndex);
    const idx = hasIndex
      ? findRegenTarget(
          prevWithMeals.meals,
          type,
          regenerateMealIndex as number,
          regenerateMealName,
        )
      : -1;
    // Рядок відомий (тап на картці), а в плані його вже немає: план змінився
    // під час запиту (pull із синку). Нічого не зливаємо; старий шлях «усі
    // страви типу» для заміни одного рядка не спрацьовує ніколи.
    if (hasIndex && idx < 0) return prev as UiNutritionDayPlan;
    let merged: NutritionDayMeal[];
    if (hasIndex) {
      // Заміна одного рядка (D1): інші страви того ж типу лишаються. З
      // відповіді береться перша страва, що не дублює назву сусідньої.
      const siblings = new Set(
        prevWithMeals.meals
          .filter((m, i) => i !== idx && m.type === type)
          .map((m) => mealNameKey(m.name)),
      );
      const pick =
        fresh.find((m) => !siblings.has(mealNameKey(m.name))) ?? fresh[0];
      merged = prevWithMeals.meals.map((m, i) =>
        i === idx && pick ? pick : m,
      );
    } else {
      let placed = false;
      merged = prevWithMeals.meals.flatMap((m) => {
        if (m.type !== type) return [m];
        if (placed) return [];
        placed = true;
        return fresh;
      });
      if (!placed) merged.push(...fresh);
    }
    interface PlanTotals {
      totalKcal?: number;
      totalProtein_g?: number;
      totalFat_g?: number;
      totalCarbs_g?: number;
    }
    const totals = merged.reduce<PlanTotals>(
      (acc, m) => ({
        totalKcal: (acc.totalKcal ?? 0) + (m.kcal ?? 0),
        totalProtein_g: (acc.totalProtein_g ?? 0) + (m.protein_g ?? 0),
        totalFat_g: (acc.totalFat_g ?? 0) + (m.fat_g ?? 0),
        totalCarbs_g: (acc.totalCarbs_g ?? 0) + (m.carbs_g ?? 0),
      }),
      {},
    );
    return { ...prevWithMeals, meals: merged, ...totals } as UiNutritionDayPlan;
  }
  return {
    ...plan,
    totalKcal: plan.totalKcal ?? undefined,
    totalProtein_g: plan.totalProtein_g ?? undefined,
    totalFat_g: plan.totalFat_g ?? undefined,
    totalCarbs_g: plan.totalCarbs_g ?? undefined,
  } as UiNutritionDayPlan;
}

function mealNameKey(name: unknown): string {
  return String(name ?? "")
    .trim()
    .toLowerCase();
}

/**
 * Де в плані рядок, який замінюють. Перевіряються `type + name` за індексом
 * із тапу; інакше рядок шукається за `type + name` деінде; без `name`
 * (виклик без назви) — лише `type` за індексом. `-1`, якщо рядка немає.
 */
export function findRegenTarget(
  meals: readonly NutritionDayMeal[],
  type: string,
  index: number,
  name?: string | null,
): number {
  const wantName = name == null ? null : mealNameKey(name);
  const matches = (m: NutritionDayMeal | undefined): boolean =>
    m != null &&
    m.type === type &&
    (wantName === null || mealNameKey(m.name) === wantName);
  if (matches(meals[index])) return index;
  if (wantName === null) return -1;
  return meals.findIndex((m) => matches(m));
}

/** Заміна не відбулась, бо план змінився, поки йшов запит (D1). */
export const STALE_DAY_PLAN_MESSAGE = "План змінився, спробуй ще раз.";

/**
 * The shopping-list API returns categories without per-item `id` /
 * `checked` (those live only in LS state). We mint them here so the
 * downstream `ShoppingList` state stays well-formed.
 */
export function adaptShoppingCategories(
  categories: readonly NutritionShoppingCategory[],
): ShoppingCategory[] {
  const minted = categories.map((cat, catIdx) => ({
    name: String(cat.name ?? ""),
    items: (Array.isArray(cat.items) ? cat.items : []).map((it, itIdx) => ({
      id: `sl_${catIdx}_${itIdx}_${generatePrefixedId("sl")}`,
      name: String(it.name ?? ""),
      quantity: String(it.quantity ?? ""),
      note: String(it.note ?? ""),
      checked: false,
    })),
  }));
  // Одна таксономія з коморою (рішення власника 2026-10-01): модель просить
  // категорії комори, але стара чи вигадана назва («Мʼясо та риба») зводиться
  // до них за назвою позиції, а не потрапляє в список як є.
  return migrateShoppingListCategories({ categories: minted }).categories;
}
