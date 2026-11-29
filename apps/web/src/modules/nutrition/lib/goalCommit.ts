/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import {
  kcalFromMacros,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";

export type GoalPrefKey =
  | "dailyTargetKcal"
  | "dailyTargetProtein_g"
  | "dailyTargetFat_g"
  | "dailyTargetCarbs_g";

/**
 * Prefs після завершеної правки одного поля цілі.
 *
 * AI-CONTEXT (рішення власника 2026-11-29): ккал виводяться з макро ЛИШЕ
 * коли задано всі три. Один чи два макро (`Білки 100`) раніше давали ціль
 * 400 ккал, попередження «менше 800» і рядок у `nutrition_goal_periods`;
 * тепер власні калорії лишаються як були, авто-калорії з неповного набору
 * очищаються, а решту макро пропонує
 * `DailyPlanMacroSuggestion`. Власне значення ккал не перезаписується:
 * лише порожнє або те, що дорівнює попередній сумі макро (M7 з аудиту).
 */
export function applyGoalCommit(
  p: NutritionPrefs,
  key: GoalPrefKey,
  v: number | null,
): NutritionPrefs {
  const next: NutritionPrefs = {
    ...p,
    [key]: v,
    adaptiveGoalEnabled: false,
  };
  if (key === "dailyTargetKcal") return next;

  const prev = {
    protein_g: p.dailyTargetProtein_g ?? 0,
    fat_g: p.dailyTargetFat_g ?? 0,
    carbs_g: p.dailyTargetCarbs_g ?? 0,
  };
  const prevCalc = Math.round(kcalFromMacros(prev));
  const isAutoKcal =
    p.dailyTargetKcal == null || p.dailyTargetKcal === prevCalc;
  if (!isAutoKcal) return next;

  const cur = {
    protein_g: next.dailyTargetProtein_g ?? 0,
    fat_g: next.dailyTargetFat_g ?? 0,
    carbs_g: next.dailyTargetCarbs_g ?? 0,
  };
  if (cur.protein_g > 0 && cur.fat_g > 0 && cur.carbs_g > 0) {
    next.dailyTargetKcal = Math.round(kcalFromMacros(cur));
  } else if (p.dailyTargetKcal != null) {
    // Авто-ккал із неповного набору макро - це число, якого людина не
    // вписувала (стара логіка давала 400 ккал з «Білки 100»). Лишити його
    // означало б «завислу» ціль: пропозиція решти мовчить або каже
    // «більше за ціль». Очищаємо: далі калорії пропонує норма з біометрії,
    // а повний набір макро знову вмикає авто-суму.
    next.dailyTargetKcal = null;
  }
  return next;
}
