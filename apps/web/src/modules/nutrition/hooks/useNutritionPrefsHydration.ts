/**
 * Last validated: 2026-10-02
 * Status: Active
 *
 * React-обгортки над `isNutritionPrefsHydrated()` (data-04).
 *
 * Читаємо гідратацію після оновлення кешу Їжі, завершення першого pull
 * або зміни контексту запису. Для гостьового кешу без рядка prefs
 * саме контекст запису визначає, що першого pull не буде.
 */
import { useSyncExternalStore } from "react";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";
import {
  getInitialPullVersion,
  subscribeInitialPull,
} from "../../../core/syncEngine/initialPullState.js";
import {
  isNutritionPrefsHydrated,
  loadLatestNutritionPrefs,
} from "../lib/nutritionStorage";
import { useNutritionSqliteReadTick } from "../lib/sqliteReadGate";
import {
  getNutritionDualWriteUserId,
  subscribeNutritionDualWriteContext,
} from "../lib/sqliteWriter";

function useNutritionPrefsReadiness() {
  useNutritionSqliteReadTick();
  useSyncExternalStore(
    subscribeInitialPull,
    getInitialPullVersion,
    getInitialPullVersion,
  );
  const userId = useSyncExternalStore(
    subscribeNutritionDualWriteContext,
    getNutritionDualWriteUserId,
    () => null,
  );
  const hydrated = isNutritionPrefsHydrated();
  return { hydrated, writable: hydrated && userId !== null };
}

export function useNutritionPrefsHydrated(): boolean {
  return useNutritionPrefsReadiness().hydrated;
}

/** Редагування вимагає прогрітого кешу та контексту запису. */
export function useNutritionPrefsWritable(): boolean {
  return useNutritionPrefsReadiness().writable;
}

export interface NutritionPrefsSnapshot {
  readonly prefs: NutritionPrefs;
  readonly writable: boolean;
}

/**
 * Живі prefs разом із готовністю редактора. Поки SQLite-кеш не наздогнав
 * запис, показуємо останнє збережене значення через оверлей.
 */
export function useNutritionPrefsSnapshot(): NutritionPrefsSnapshot {
  const writable = useNutritionPrefsWritable();
  return { prefs: loadLatestNutritionPrefs(), writable };
}
