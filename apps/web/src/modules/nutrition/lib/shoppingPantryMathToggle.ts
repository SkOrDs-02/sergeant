/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Єдине джерело тумблера «Враховувати комору» у списку покупок: його читає і
 * картка (`useShoppingListPantryMath`), і перенесення в комору
 * (`useShoppingToPantry`), тож показана кількість і кількість, що лягає в
 * комору, завжди узгоджені (R1). Значення живе в сховищі, підписка реактивна.
 */
import { safeReadLS, safeWriteLS } from "@shared/lib/storage/storage";

/** Ключ тумблера — не сам розрахунок, лише вибір користувача. */
export const SHOPPING_PANTRY_MATH_TOGGLE_KEY =
  "nutrition_shopping_pantry_math_v1";

const listeners = new Set<() => void>();

export function getShoppingPantryMathEnabled(): boolean {
  return safeReadLS<boolean>(SHOPPING_PANTRY_MATH_TOGGLE_KEY) ?? true;
}

export function setShoppingPantryMathEnabled(next: boolean): void {
  safeWriteLS(SHOPPING_PANTRY_MATH_TOGGLE_KEY, next);
  for (const l of listeners) l();
}

export function subscribeShoppingPantryMath(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
