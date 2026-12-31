/**
 * Last validated: 2026-12-31
 * Status: Active
 *
 * Цільова вага з «Моєї норми» (Їжа) для графіків ваги у Фізруку. Живе в
 * `core/profile`, щоб Фізрук не знав про розкладку Їжі.
 */
import { getCachedNutritionSqliteState } from "../../modules/nutrition/lib/sqliteReader";
import { useNutritionSqliteReadTick } from "../../modules/nutrition/lib/sqliteReadGate";

/**
 * `undefined`, коли ціль не задана або мета вже не схуднення: поле цільової
 * ваги видно лише за цієї мети, тож інакше число лишилось від старої.
 */
export function useGoalWeightKg(): number | undefined {
  useNutritionSqliteReadTick();
  const { prefs } = getCachedNutritionSqliteState();
  return prefs?.adaptiveGoalIntent === "cutting"
    ? (prefs.goalWeightKg ?? undefined)
    : undefined;
}
