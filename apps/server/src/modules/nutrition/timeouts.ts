/**
 * AI-call timeout budgets per nutrition feature.
 *
 * Tuned to model latency p95 + retry headroom. These were previously inline
 * magic numbers spread across the nutrition handlers; consolidated here so
 * bumps and audits live in one place. Track changes in
 * `docs/work/specs/tech-debt/backend.md` when adjusting.
 */
export const NUTRITION_AI_TIMEOUTS_MS = {
  /** `day-plan.ts` — generate single day meal plan. */
  dayPlan: 30_000,
  /**
   * `week-plan.ts` — generate weekly meal plan (longer model call). 50 с, бо
   * відповідь з кількостями інгредієнтів до 4000 токенів (було 35 с / 2000).
   * Клієнтського таймаута в `nutritionApi.weekPlan` немає, а keep-alive
   * сервера 65 с (`index.ts`), тож бюджет влазить.
   */
  weekPlan: 50_000,
  /** `recommend-recipes.ts` — recipe recommendations (largest budget). */
  recommendRecipes: 45_000,
  /** `shopping-list.ts` — derive shopping list from meal plan. */
  shoppingList: 25_000,
  /** `food-search.ts` — external food DB search via fetch. */
  foodSearch: 8_000,
} as const;
