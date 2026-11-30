/**
 * Last validated: 2026-06-15
 * Status: Active
 */
import { useState, type Dispatch, type SetStateAction } from "react";

import { useNutritionPlanState } from "./useNutritionPlanState";

// Recipes/week-plan/day-plan payloads come from LLM responses. Their
// exact shape is validated at the consumer (`RecipesCard`, `DailyPlanCard`,
// `useNutritionRemoteActions`), so the UI-state hook just stores them
// as opaque objects keyed by field names the consumers agree on.
export type NutritionRecipe = Record<string, unknown>;
export type NutritionWeekPlan = {
  days?: unknown[];
  shoppingList?: unknown[];
  [key: string]: unknown;
};
export type NutritionDayPlan = {
  meals?: unknown[] | undefined;
  totalKcal?: number | undefined;
  note?: string | undefined;
  [key: string]: unknown;
};

export interface EditingMealState {
  id?: string;
  date?: string;
  [key: string]: unknown;
}

export interface UseNutritionUiStateResult {
  editingMeal: EditingMealState | null;
  setEditingMeal: Dispatch<SetStateAction<EditingMealState | null>>;

  recipes: NutritionRecipe[];
  setRecipes: Dispatch<SetStateAction<NutritionRecipe[]>>;
  recipesTried: boolean;
  setRecipesTried: Dispatch<SetStateAction<boolean>>;
  recipesRaw: string;
  /**
   * Разовий вибір «сьогодні готую в…» (id приладу або назва свого). Не в
   * prefs і не в сховищі: живе, поки відкритий екран рецептів.
   */
  preferredEquipment: string | null;
  setPreferredEquipment: Dispatch<SetStateAction<string | null>>;
  setRecipesRaw: Dispatch<SetStateAction<string>>;

  weekPlan: NutritionWeekPlan | null;
  setWeekPlan: Dispatch<SetStateAction<NutritionWeekPlan | null>>;
  weekPlanRaw: string;
  setWeekPlanRaw: Dispatch<SetStateAction<string>>;
  weekPlanBusy: boolean;
  setWeekPlanBusy: Dispatch<SetStateAction<boolean>>;

  dayPlan: NutritionDayPlan | null;
  setDayPlan: Dispatch<SetStateAction<NutritionDayPlan | null>>;
  /** Час генерації денного плану (unix ms) — підпис свіжості в картці. */
  dayPlanSavedAt: number | null;
  dayPlanBusy: boolean;
  setDayPlanBusy: Dispatch<SetStateAction<boolean>>;

  shoppingBusy: boolean;
  setShoppingBusy: Dispatch<SetStateAction<boolean>>;

  pantryScannerOpen: boolean;
  setPantryScannerOpen: Dispatch<SetStateAction<boolean>>;
  pantryScanStatus: string;
  setPantryScanStatus: Dispatch<SetStateAction<string>>;
}

export function useNutritionUiState(): UseNutritionUiStateResult {
  const [editingMeal, setEditingMeal] = useState<EditingMealState | null>(null);

  const [recipes, setRecipes] = useState<NutritionRecipe[]>([]);
  const [recipesTried, setRecipesTried] = useState(false);
  const [recipesRaw, setRecipesRaw] = useState("");
  const [preferredEquipment, setPreferredEquipment] = useState<string | null>(
    null,
  );

  // Самі плани переживають розмонтування модуля і закриття застосунку —
  // сховище й обґрунтування живуть у `useNutritionPlanState`. Busy-прапорці
  // лишаються тут: вони описують поточний запит, а не результат.
  const {
    weekPlan,
    setWeekPlan,
    weekPlanRaw,
    setWeekPlanRaw,
    dayPlan,
    setDayPlan,
    dayPlanSavedAt,
  } = useNutritionPlanState();
  const [weekPlanBusy, setWeekPlanBusy] = useState(false);

  const [dayPlanBusy, setDayPlanBusy] = useState(false);

  const [shoppingBusy, setShoppingBusy] = useState(false);

  const [pantryScannerOpen, setPantryScannerOpen] = useState(false);
  const [pantryScanStatus, setPantryScanStatus] = useState("");

  return {
    editingMeal,
    setEditingMeal,
    recipes,
    setRecipes,
    recipesTried,
    setRecipesTried,
    recipesRaw,
    setRecipesRaw,
    preferredEquipment,
    setPreferredEquipment,
    weekPlan,
    setWeekPlan,
    weekPlanRaw,
    setWeekPlanRaw,
    weekPlanBusy,
    setWeekPlanBusy,
    dayPlan,
    setDayPlan,
    dayPlanSavedAt,
    dayPlanBusy,
    setDayPlanBusy,
    shoppingBusy,
    setShoppingBusy,
    pantryScannerOpen,
    setPantryScannerOpen,
    pantryScanStatus,
    setPantryScanStatus,
  };
}
