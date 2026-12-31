import { formatNumberUk } from "@sergeant/shared";
import { todayISODate } from "@sergeant/nutrition-domain";
import {
  loadNutritionLog,
  loadNutritionPrefs,
} from "../../../modules/nutrition/lib/nutritionStorage";
import {
  missingBiometricsFieldsForTdee,
  readBiometrics,
  type MissingBiometricsField,
} from "../../profile/biometrics";
import { readTodayProteinGoal } from "../../../modules/nutrition/lib/trainingDayProtein";
import { computeNutritionTargetsFromBiometrics } from "../../../modules/nutrition/lib/tdee";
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

const MISSING_LABEL: Record<MissingBiometricsField, string> = {
  heightCm: "зріст",
  birthDate: "дата народження",
  sex: "стать",
  activityLevel: "рівень активності",
  weightKg: "вага",
};

/**
 * Норма за біометрією профілю (Mifflin-St Jeor, підтримка ваги) або чесне
 * «чого бракує». Це оцінка, а не ціль людини: називається так вголос.
 */
function profileNorm(): { kcal: number; protein: number } | string {
  const bio = readBiometrics();
  const t = computeNutritionTargetsFromBiometrics(bio, "maintenance");
  if (t) return { kcal: Math.round(t.kcal), protein: Math.round(t.protein_g) };
  const missing = missingBiometricsFieldsForTdee(bio).map(
    (f) => MISSING_LABEL[f],
  );
  return `У профілі бракує: ${missing.join(", ")}. Спитай людину й запиши через set_profile (вагу пише log_weight).`;
}

function round(n: number): string {
  return formatNumberUk(Math.round(n));
}

/** Чому ціль білка сьогодні вища за звичну: інакше модель бачить два числа. */
function trainingBonusText(bonusG: number): string {
  return bonusG > 0 ? ` (у цілі вже +${bonusG} г за тренувальний день)` : "";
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
  const todayProtein = readTodayProteinGoal(prefs, prefs.dailyTargetProtein_g);
  const targetProtein = todayProtein.proteinGoalG ?? 0;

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
      `Залишилось білка: ${round(Math.max(0, targetProtein - eatenProtein))} г${trainingBonusText(todayProtein.bonusG)}`,
    );
  }
  if (targetKcal <= 0 && targetProtein <= 0) {
    const norm = profileNorm();
    if (typeof norm === "string") {
      parts.push(`${NO_GOAL_HINT} ${norm}`);
    } else {
      parts.push(
        `Ціль не задана; оцінка норми за профілем (підтримка ваги): ${round(norm.kcal)} ккал, білок ${round(norm.protein)} г. Це розрахунок, не ціль людини: так і скажи й запропонуй set_daily_plan`,
        `Залишилось за оцінкою: ${round(Math.max(0, norm.kcal - eatenKcal))} ккал`,
      );
    }
  }
  if (focus) parts.push(`Фокус: ${focus}`);
  if (meal_type) parts.push(`Тип прийому: ${meal_type}`);
  return `${parts.join(". ")}.`;
}

export function planMealsText(input: PlanMealsForDayAction["input"]): string {
  const { target_kcal, meals_count, preferences } = input;
  const prefs = loadNutritionPrefs();
  let targetKcal = Number(target_kcal) || Number(prefs.dailyTargetKcal) || 0;
  let estimated = false;
  if (targetKcal <= 0) {
    const norm = profileNorm();
    if (typeof norm === "string") {
      return `Калорійну ціль не передано і не задано в застосунку. ${NO_GOAL_HINT} ${norm}`;
    }
    targetKcal = norm.kcal;
    estimated = true;
  }
  const rawCount = Math.floor(Number(meals_count));
  const count =
    Number.isFinite(rawCount) && rawCount >= 1 ? Math.min(rawCount, 8) : 3;
  const parts = [
    `Планую ${count} прийомів на ${formatNumberUk(targetKcal)} ккал/день${estimated ? " (оцінка норми за профілем, не ціль людини)" : ""}`,
    `Приблизно ${round(targetKcal / count)} ккал на прийом`,
  ];
  if (preferences) parts.push(`Побажання: ${preferences}`);
  const todayProtein = readTodayProteinGoal(prefs, prefs.dailyTargetProtein_g);
  if (todayProtein.proteinGoalG) {
    parts.push(
      `Ціль білка: ${formatNumberUk(todayProtein.proteinGoalG)} г/день${trainingBonusText(todayProtein.bonusG)}`,
    );
  }
  return `${parts.join(". ")}.`;
}
