/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { useEffect, useState } from "react";
import { useModuleFirstRun } from "../../../core/onboarding/useModuleFirstRun";
import type { NutritionPage, MenuSubTab } from "../lib/nutritionRouter";

interface UseNutritionFirstRunParams {
  activePage: NutritionPage;
  menuSubTab: MenuSubTab;
}

interface UseNutritionFirstRunResult {
  /**
   * True when the user is on the Menu→Plan tab for the very first
   * Nutrition session. Drive the `firstRunHint` banner on DailyPlanCard.
   */
  firstRunNutritionActive: boolean;
  /** Persist the seen flag and collapse the first-run surface. */
  markNutritionSeen: () => void;
  /**
   * Collapse the latched first-run surface in the current tab without
   * writing the seen flag. Used by the dismiss callback in NutritionApp
   * alongside `markNutritionSeen()`.
   */
  setFirstRunNutritionSurface: (value: boolean) => void;
}

/**
 * Encapsulates the per-session first-run banner latch for NutritionApp.
 *
 * AI-CONTEXT (рішення власника 2026-11-29): перший вхід у модуль більше НЕ
 * перекидає на «Меню → План на день». Раніше нового користувача з
 * `/nutrition` відправляло у форму AI-плану з порожніми цілями; тепер він
 * лишається на «Огляді», де вже є явні перші кроки: «Задати ціль» (веде в
 * «Меню», де цілі редагуються) і «Додай перший прийом». `pwaAction` і
 * явні deep-link-и тому нічого не перекривають: перекидання, яке вони
 * перекривали, прибрано. Прапор «вже бачив модуль»
 * (`markSeen`) ставиться, щойно модуль відкрито (перший візит у будь-який
 * екран, зазвичай «Огляд»), а не лише після заходу в «Меню → План»;
 * банер першого запуску на DailyPlanCard лишається в межах першої сесії.
 *
 * AI-CONTEXT: extracted from NutritionApp.tsx (card A4, PR-plan-web-2026-05)
 * to satisfy Hard Rule #18 max-lines: 600.
 */
export function useNutritionFirstRun({
  activePage,
  menuSubTab,
}: UseNutritionFirstRunParams): UseNutritionFirstRunResult {
  const { firstRun: firstRunNutrition, markSeen: markNutritionSeen } =
    useModuleFirstRun("nutrition");

  // Latch the initial `firstRun` so `markSeen()` (or any cross-tab
  // edit to the seen flag) doesn't yank the banner away mid-session.
  // The banner itself dismounts on dismiss via `onDismiss`.
  const [firstRunNutritionSurface, setFirstRunNutritionSurface] =
    useState(firstRunNutrition);
  if (firstRunNutrition && !firstRunNutritionSurface) {
    setFirstRunNutritionSurface(true);
  }

  // Перший візит у модуль = «побачив»; інакше після прибраного перекидання
  // прапор не ставився б ніколи, доки людина випадково не зайде в «Меню».
  useEffect(() => {
    if (firstRunNutrition) markNutritionSeen();
  }, [firstRunNutrition, markNutritionSeen]);

  const firstRunNutritionActive =
    firstRunNutritionSurface && activePage === "menu" && menuSubTab === "plan";

  return {
    firstRunNutritionActive,
    markNutritionSeen,
    setFirstRunNutritionSurface,
  };
}
