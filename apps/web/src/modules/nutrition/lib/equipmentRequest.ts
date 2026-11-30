/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Поле `equipment` у запитах генераторів (спека nutrition-kitchen-equipment).
 * Порожня техніка дає `undefined`: поле в запит НЕ кладеться, і запит та
 * відповідь байт-у-байт такі, як до фічі.
 */
import {
  canonicalizeEquipment,
  canonicalizePreferred,
  equipmentNameKey,
} from "@sergeant/nutrition-domain";
import type {
  NutritionEquipmentInput,
  NutritionRecipeEquipmentInput,
} from "@shared/api";

export interface EquipmentPrefsLike {
  kitchenEquipment?: readonly string[] | undefined;
  kitchenEquipmentCustom?: readonly string[] | undefined;
}

/** `equipment` для денного й тижневого плану. */
export function equipmentRequest(
  prefs: EquipmentPrefsLike,
): NutritionEquipmentInput | undefined {
  const { owned, custom } = canonicalizeEquipment(
    prefs.kitchenEquipment,
    prefs.kitchenEquipmentCustom,
  );
  if (owned.length === 0 && custom.length === 0) return undefined;
  return { owned, custom };
}

/**
 * Разовий вибір «сьогодні готую в…», якщо він ще в списку користувача: `id`
 * зі списку або назва свого приладу. Інакше `null`: людина встигла прибрати
 * прилад, і застарілий вибір не повинен ні йти в запит, ні розрізняти кеш.
 */
export function resolvePreferredEquipment(
  prefs: EquipmentPrefsLike,
  preferred: string | null | undefined,
): string | null {
  // «Духовка» і `oven` це один прилад: вибір зводимо до id, як і список.
  const p = canonicalizePreferred(preferred);
  if (!p) return null;
  const { owned, custom } = canonicalizeEquipment(
    prefs.kitchenEquipment,
    prefs.kitchenEquipmentCustom,
  );
  if ((owned as string[]).includes(p)) return p;
  const key = equipmentNameKey(p);
  if (!key) return null;
  return custom.find((c) => equipmentNameKey(c) === key) ?? null;
}

/** `preferences.equipment` для рецептів: список плюс разовий вибір. */
export function recipeEquipmentRequest(
  prefs: EquipmentPrefsLike,
  preferred?: string | null,
): NutritionRecipeEquipmentInput | undefined {
  const base = equipmentRequest(prefs);
  if (!base) return undefined;
  const pick = resolvePreferredEquipment(prefs, preferred);
  return pick ? { ...base, preferred: pick } : base;
}
