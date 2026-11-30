/**
 * Last validated: 2026-11-30
 * Status: Active
 */
import { useCallback, useMemo, useState } from "react";
import {
  buildRecipeCacheKey,
  buildRecipeEquipmentKey,
  readRecipeCache,
  type RecipeCacheEntry,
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

/**
 * Ключ кешу рецептів, його технічна частина і запис кешу під поточним ключем.
 * Запис перечитується не лише від ключа, а й після кожного запису в кеш
 * (`notifyRecipeCacheWritten`): інакше підказка про кеш сеансу застарівала б
 * після генерації під тим самим ключем.
 */
export function useRecipeCacheState({
  pantryItems,
  prefs,
  preferredEquipment,
}: RecipeCacheStateArgs): {
  recipeCacheKey: string;
  equipmentKey: string;
  recipeCacheEntry: RecipeCacheEntry | null;
  notifyRecipeCacheWritten: () => void;
} {
  const [cacheVersion, setCacheVersion] = useState(0);
  const notifyRecipeCacheWritten = useCallback(
    () => setCacheVersion((v) => v + 1),
    [],
  );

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
  const recipeCacheEntry = useMemo(
    () => readRecipeCache(recipeCacheKey),
    // `cacheVersion` свідомо в залежностях: перечитати після запису в кеш.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recipeCacheKey, cacheVersion],
  );

  return {
    recipeCacheKey,
    equipmentKey,
    recipeCacheEntry,
    notifyRecipeCacheWritten,
  };
}
