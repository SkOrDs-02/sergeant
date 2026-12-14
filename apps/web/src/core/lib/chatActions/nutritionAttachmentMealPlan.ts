/**
 * Status: Active
 *
 * Запис раціону, розпізнаного з файлу чи скріна в чаті (спека
 * `docs/work/specs/hubchat-attachments.md`, PR-5). Один день стає денним
 * планом Харчування, два й більше днів стають тижневим планом (Pro,
 * `nutrition.weekPlan`; гейт стоїть на кнопці картки). Обидва записи
 * замінюють поточний план, як і генерація в модулі.
 */
import type { AttachmentMealPlan } from "@sergeant/shared";
import {
  labelForMealType,
  mealTypeByHour,
  type MealTypeId,
} from "@sergeant/nutrition-domain";
import { formatNumberUk } from "@sergeant/shared";
import {
  loadDayPlan,
  loadWeekPlan,
  saveDayPlan,
  saveWeekPlan,
} from "../../../modules/nutrition/lib/planStorage";

type PlanMeal = AttachmentMealPlan["days"][number]["meals"][number];

const BY_ORDER: readonly MealTypeId[] = ["breakfast", "lunch", "dinner"];

/** Тип прийому: з часу «08:30», інакше за порядком у дні. */
export function planMealType(meal: PlanMeal, index: number): MealTypeId {
  const m = meal.time?.trim().match(/^(\d{1,2})(?:[:.]\d{2})?\b/);
  const hour = m ? Number(m[1]) : NaN;
  if (Number.isInteger(hour) && hour >= 0 && hour < 24) {
    return mealTypeByHour(hour);
  }
  return BY_ORDER[index] ?? "snack";
}

export function isWeekMealPlan(plan: AttachmentMealPlan): boolean {
  return plan.days.filter((d) => d.meals.length > 0).length > 1;
}

/** Чи є вже план, який цей запис замінить. */
export function mealPlanWouldReplace(plan: AttachmentMealPlan): boolean {
  return isWeekMealPlan(plan)
    ? loadWeekPlan() !== null
    : loadDayPlan() !== null;
}

function weekMealLine(m: PlanMeal): string {
  const time = m.time?.trim() ? `${m.time.trim()} ` : "";
  const kcal =
    m.kcal != null ? `, ${formatNumberUk(Math.round(m.kcal))} ккал` : "";
  return `${time}${m.name}${kcal}`;
}

export interface AttachmentMealPlanResult {
  kind: "day" | "week";
  days: number;
  meals: number;
}

export function recordAttachmentMealPlan(
  plan: AttachmentMealPlan,
): AttachmentMealPlanResult {
  const days = plan.days.filter((d) => d.meals.length > 0);
  const day = days[0];
  if (!day) throw new Error("У раціоні немає жодного прийому.");
  const meals = days.reduce((n, d) => n + d.meals.length, 0);

  if (days.length > 1) {
    saveWeekPlan(
      {
        days: days.map((d) => ({
          label: d.label,
          note: "",
          meals: d.meals.map(weekMealLine),
        })),
        shoppingList: [],
      },
      "",
    );
    return { kind: "week", days: days.length, meals };
  }

  const kcals = day.meals
    .map((m) => m.kcal)
    .filter((k): k is number => k != null);
  saveDayPlan({
    meals: day.meals.map((m, i) => {
      const type = planMealType(m, i);
      return {
        type,
        label: labelForMealType(type),
        name: m.name,
        description: m.notes ?? "",
        ingredients: [],
        kcal: m.kcal,
        protein_g: null,
        fat_g: null,
        carbs_g: null,
      };
    }),
    ...(kcals.length
      ? { totalKcal: Math.round(kcals.reduce((a, b) => a + b, 0)) }
      : {}),
    totalProtein_g: null,
    totalFat_g: null,
    totalCarbs_g: null,
    note: plan.title ?? "",
  });
  return { kind: "day", days: 1, meals };
}
