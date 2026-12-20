/** Status: Active */
import {
  safeReadLSDurable,
  safeWriteLSDurable,
} from "@shared/lib/storage/storage";
import type { Meal } from "@sergeant/nutrition-domain";

const KEY = "nutrition_day_confirmation_v1";
type Confirmations = Record<string, string>;

// Only a change detector for the current local snapshot. Do not store a second copy of the journal.
function signature(meals: readonly Meal[]) {
  const rows = meals
    .map((m) => [
      m.id,
      m.name,
      m.amount_g,
      m.time,
      m.mealType,
      m.foodId,
      m.macros?.kcal,
      m.macros?.protein_g,
      m.macros?.fat_g,
      m.macros?.carbs_g,
    ])
    .map((r) => JSON.stringify(r))
    .sort();
  let hash = 0;
  for (const row of rows)
    for (let i = 0; i < row.length; i++)
      hash = (Math.imul(hash, 31) + row.charCodeAt(i)) | 0;
  return meals.length + "." + hash;
}
export function readConfirmations(): Confirmations {
  const data = safeReadLSDurable<Confirmations>(KEY);
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}
export function isConfirmed(
  data: Confirmations,
  date: string,
  meals: readonly Meal[],
) {
  return (
    meals.length > 0 &&
    data[date] !== undefined &&
    data[date] === signature(meals)
  );
}
export function saveConfirmation(
  date: string,
  meals: readonly Meal[],
  confirmed: boolean,
) {
  const next = { ...readConfirmations() };
  if (confirmed && meals.length) next[date] = signature(meals);
  else delete next[date];
  if (!safeWriteLSDurable(KEY, next)) return null;
  return readConfirmations()[date] === next[date] ? next : null;
}
