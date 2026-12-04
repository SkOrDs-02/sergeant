import { formatNumberUk } from "@sergeant/shared";
import { todayISODate } from "@sergeant/nutrition-domain";
import {
  loadNutritionLog,
  loadNutritionPrefs,
} from "../../../modules/nutrition/lib/nutritionStorage";
import type { PlanMealsForDayAction, SuggestMealAction } from "./types";

/**
 * Тексти-підказки `suggest_meal` і `plan_meals_for_day` (read-only).
 *
 * AI-CONTEXT: до 2026-12 без заданої цілі тут підставлялись вигадані 2000 ккал
 * і 120 г білка, і модель переказувала їх як ціль людини. Тепер незадана ціль
 * називається вголос, а залишок рахується лише від справжньої цілі.
 */

const NO_GOAL_HINT =
  "Ціль не задана: не вигадуй її, скажи про це людині й запропонуй set_daily_plan.";

function round(n: number): string {
  return formatNumberUk(Math.round(n));
}

export function suggestMealText(input: SuggestMealAction["input"]): string {
  const { focus, meal_type } = input;
  const prefs = loadNutritionPrefs();
  const meals = loadNutritionLog()[todayISODate()]?.meals ?? [];
  const sum = (
    pick: (m: (typeof meals)[number]) => number | null | undefined,
  ) => meals.reduce((s, m) => s + (pick(m) ?? 0), 0);
  const eatenKcal = sum((m) => m?.macros?.kcal);
  const eatenProtein = sum((m) => m?.macros?.protein_g);
  const targetKcal = Number(prefs.dailyTargetKcal) || 0;
  const targetProtein = Number(prefs.dailyTargetProtein_g) || 0;

  const parts = [
    `Зʼїдено сьогодні: ${round(eatenKcal)} ккал, ${round(eatenProtein)} г білка`,
  ];
  if (targetKcal > 0) {
    parts.push(
      `Залишилось: ${round(Math.max(0, targetKcal - eatenKcal))} ккал`,
    );
  }
  if (targetProtein > 0) {
    parts.push(
      `Залишилось білка: ${round(Math.max(0, targetProtein - eatenProtein))} г`,
    );
  }
  if (targetKcal <= 0 && targetProtein <= 0) parts.push(NO_GOAL_HINT);
  if (focus) parts.push(`Фокус: ${focus}`);
  if (meal_type) parts.push(`Тип прийому: ${meal_type}`);
  return `${parts.join(". ")}.`;
}

export function planMealsText(input: PlanMealsForDayAction["input"]): string {
  const { target_kcal, meals_count, preferences } = input;
  const prefs = loadNutritionPrefs();
  const targetKcal = Number(target_kcal) || Number(prefs.dailyTargetKcal) || 0;
  if (targetKcal <= 0) {
    return `Калорійну ціль не передано і не задано в застосунку. ${NO_GOAL_HINT}`;
  }
  const rawCount = Math.floor(Number(meals_count));
  const count =
    Number.isFinite(rawCount) && rawCount >= 1 ? Math.min(rawCount, 8) : 3;
  const parts = [
    `Планую ${count} прийомів на ${formatNumberUk(targetKcal)} ккал/день`,
    `Приблизно ${round(targetKcal / count)} ккал на прийом`,
  ];
  if (preferences) parts.push(`Побажання: ${preferences}`);
  if (prefs.dailyTargetProtein_g) {
    parts.push(
      `Ціль білка: ${formatNumberUk(prefs.dailyTargetProtein_g)} г/день`,
    );
  }
  return `${parts.join(". ")}.`;
}
