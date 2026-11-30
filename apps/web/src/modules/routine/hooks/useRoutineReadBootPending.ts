/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * `true`, доки локальний read-boot Рутини не дав першого рішення — тоді порожній
 * стан («Звичок ще немає», «–», нулі зведення) ще неправдивий. Стан веде
 * `lib/readBootState.ts`, цей хук лише підписує React.
 */
import { useSyncExternalStore } from "react";
import {
  isRoutineReadBootPending,
  subscribeRoutineReadBoot,
} from "../lib/readBootState";

export function useRoutineReadBootPending(): boolean {
  return useSyncExternalStore(
    subscribeRoutineReadBoot,
    isRoutineReadBootPending,
    () => false,
  );
}
