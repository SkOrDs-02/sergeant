/**
 * Last validated: 2026-11-30
 * Status: Active
 */
import { useMemo } from "react";
import { canonicalizePreferred } from "@sergeant/nutrition-domain";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import { useNutritionPrefsHydrated } from "./useNutritionPrefsHydration";
import {
  buildRecipeCacheKey,
  buildRecipeEquipmentKey,
} from "../lib/recipeCache";

interface RecipeCacheStateArgs {
  pantryItems: ReadonlyArray<{ name?: unknown }>;
  prefs: {
    goal?: unknown;
    servings?: unknown;
    timeMinutes?: unknown;
    exclude?: unknown;
    kitchenEquipment?: unknown;
    kitchenEquipmentCustom?: unknown;
  };
  /** Разовий вибір приладу, уже звірений зі списком (`resolvePreferredEquipment`). */
  preferredEquipment: string | null | undefined;
}

/** Ключ кешу рецептів і його технічна частина. */
export function useRecipeCacheState({
  pantryItems,
  prefs,
  preferredEquipment,
}: RecipeCacheStateArgs): {
  recipeCacheKey: string;
  /** Підпис списку й разового вибору разом (для запитів у польоті). */
  equipmentKey: string;
  /** Підпис лише списку техніки з налаштувань. */
  equipmentListKey: string;
  /** Разовий вибір «Сьогодні готую в» (канонічний) або "". */
  preferredKey: string;
  /**
   * Prefs гідратовано і перший pull завершився: до цього ключі техніки це
   * дефолти чи неповні дані, і їхня зміна не «зміна техніки».
   */
  equipmentReady: boolean;
} {
  const { goal, servings, timeMinutes, exclude } = prefs;
  const { kitchenEquipment, kitchenEquipmentCustom } = prefs;
  const recipeCacheKey = useMemo(
    () =>
      buildRecipeCacheKey("all", pantryItems, {
        goal,
        servings,
        timeMinutes,
        exclude,
        kitchenEquipment,
        kitchenEquipmentCustom,
        preferredEquipment,
      }),
    [
      pantryItems,
      goal,
      servings,
      timeMinutes,
      exclude,
      kitchenEquipment,
      kitchenEquipmentCustom,
      preferredEquipment,
    ],
  );
  const equipmentKey = useMemo(
    () =>
      buildRecipeEquipmentKey({
        kitchenEquipment,
        kitchenEquipmentCustom,
        preferredEquipment,
      }),
    [kitchenEquipment, kitchenEquipmentCustom, preferredEquipment],
  );
  const equipmentListKey = useMemo(
    () => buildRecipeEquipmentKey({ kitchenEquipment, kitchenEquipmentCustom }),
    [kitchenEquipment, kitchenEquipmentCustom],
  );
  const preferredKey = canonicalizePreferred(preferredEquipment) ?? "";
  const prefsHydrated = useNutritionPrefsHydrated();
  const firstPullPhase = useFirstCloudPullPhase();
  const equipmentReady = prefsHydrated && firstPullPhase !== "loading";

  return {
    recipeCacheKey,
    equipmentKey,
    equipmentListKey,
    preferredKey,
    equipmentReady,
  };
}
