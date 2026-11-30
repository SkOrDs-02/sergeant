import { useCallback, useEffect, useState } from "react";
import {
  ROUTINE_EVENT,
  loadRoutineState,
  setPref,
} from "../lib/routineStorage";
import type { RoutineState } from "../lib/types";

/**
 * Reactive routine state with same-tab (`hub-routine-storage`) sync.
 * Extracted from settings sections that previously duplicated this
 * subscription.
 *
 * Кросс-вкладкового `storage`-слухача тут немає навмисно: запис в LS знято
 * (Stage 8 PR #057r-tombstone), тож `storage`-подія з ключем Рутини більше не
 * приходить ніколи. Стан живе в SQLite-кеші, а не в `localStorage`.
 */
export function useRoutineState() {
  const [routine, setRoutine] = useState<RoutineState>(() =>
    loadRoutineState(),
  );

  useEffect(() => {
    const handler = () => setRoutine(loadRoutineState());
    window.addEventListener(ROUTINE_EVENT, handler);
    return () => {
      window.removeEventListener(ROUTINE_EVENT, handler);
    };
  }, []);

  // Запис робимо в обробнику, а не всередині updater-а `setRoutine`: updater
  // має бути чистим (React може викликати його повторно, у render-фазі), а
  // `setPref` пише в SQLite й кидає `ROUTINE_EVENT`. Базою береться живий кеш,
  // а не замкнений рендер: подія могла прийти між рендерами.
  const updatePref = useCallback((key: string, value: unknown) => {
    setRoutine(setPref(loadRoutineState(), key, value));
  }, []);

  return { routine, setRoutine, updatePref };
}
