/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Єдине джерело тумблера «Враховувати комору» у списку покупок: його читає і
 * картка (`useShoppingListPantryMath`), і перенесення в комору
 * (`useShoppingToPantry`), тож показана кількість і кількість, що лягає в
 * комору, завжди узгоджені (R1). Значення живе в сховищі, підписка реактивна.
 */
import { useSyncExternalStore } from "react";
import {
  safeReadLS,
  safeWriteLS,
  webKVStore,
} from "@shared/lib/storage/storage";
import { useStorageReady } from "../../../core/db/storageReady";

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
  // Інша вкладка змінила тумблер: після bootstrap ключ живе в SQLite
  // `kv_store`, і DOM-подія `storage` туди не доходить. Спільний механізм
  // сховища - `webKVStore.onChange` (BroadcastChannel("kv-store") для
  // SQLite-бекенду, `storage` для localStorage-фолбеку).
  const unsubscribeKv = webKVStore.onChange(
    SHOPPING_PANTRY_MATH_TOGGLE_KEY,
    listener,
  );
  return () => {
    listeners.delete(listener);
    unsubscribeKv();
  };
}

/**
 * Реактивне значення тумблера. `useStorageReady` перечитує його, щойно
 * сховище стало готовим: після жорсткого перезавантаження до bootstrap
 * `kv_store` читається сирий `localStorage`, де ключа ще немає, і вимкнений
 * тумблер здавався б увімкненим.
 */
export function useShoppingPantryMathEnabled(): boolean {
  useStorageReady();
  return useSyncExternalStore(
    subscribeShoppingPantryMath,
    getShoppingPantryMathEnabled,
    getShoppingPantryMathEnabled,
  );
}
