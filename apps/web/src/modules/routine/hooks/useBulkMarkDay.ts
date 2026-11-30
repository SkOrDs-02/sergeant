/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * «Відмітити всі» за день зі скасуванням. Тост несе дію «Скасувати», що
 * повертає відмітки цього дня до стану ДО масової дії.
 *
 * AI-CONTEXT: відкат не затирає весь стан знімком `prev`: між тостом і
 * тапом могла прийти синхронізація чи інша правка. Тому знімок — це лише
 * id звичок, які масова відмітка справді змінила, і відкат знімає день
 * саме в них на СВІЖОМУ стані. Заявлені «не зміг» масова дія не чіпає
 * (домен їх пропускає), тож відновлювати їх не треба.
 *
 * Телеметрія: масова дія шле одну агреговану подію `source: "bulk"`, а не
 * N подій по звичках, тож і відкат не шле хибних `undone` по кожній (на
 * відміну від хабового undo, де пряма подія була по конкретній звичці).
 */
import { useCallback, type Dispatch, type SetStateAction } from "react";
import { hapticSuccess } from "@shared/lib/adapters/haptic";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import {
  ANALYTICS_EVENTS,
  trackEvent,
} from "../../../core/observability/analytics";
import { readSignalContext } from "../../../core/observability/valueSignalAttribution";
import {
  loadRoutineState,
  markAllScheduledHabitsComplete,
  saveRoutineState,
} from "../lib/routineStorage";
import { noteManualCompletionChange } from "../lib/routineCounterStorage";
import type { RoutineState } from "../lib/types";

const BULK_DONE_MSG = "Відмічено звичок:";
const BULK_UNDO_LABEL = "Скасувати";

/** id звичок, у яких масова відмітка додала `dateKey`. */
export function bulkMarkedHabitIds(
  prev: RoutineState,
  next: RoutineState,
  dateKey: string,
): string[] {
  return next.habits
    .map((h) => h.id)
    .filter(
      (id) =>
        (next.completions[id] ?? []).includes(dateKey) &&
        !(prev.completions[id] ?? []).includes(dateKey),
    );
}

/** Знімає `dateKey` у вказаних звичок; якщо нічого знімати, повертає той самий state. */
export function revertBulkMark(
  state: RoutineState,
  habitIds: readonly string[],
  dateKey: string,
): RoutineState {
  let completions = state.completions;
  for (const id of habitIds) {
    const list = completions[id] ?? [];
    if (!list.includes(dateKey)) continue;
    completions = { ...completions, [id]: list.filter((d) => d !== dateKey) };
  }
  return completions === state.completions ? state : { ...state, completions };
}

export function useBulkMarkDay(
  range: { startKey: string; endKey: string },
  setRoutine: Dispatch<SetStateAction<RoutineState>>,
): () => void {
  const toast = useToast();
  const { startKey, endKey } = range;

  return useCallback(() => {
    const dk = startKey;
    if (startKey !== endKey) return;
    // Eager compute + persist поза updater-ом: `markAllScheduledHabitsComplete`
    // персистить і емітить `ROUTINE_EVENT`, тож у render-фазі йому не місце.
    const prev = loadRoutineState();
    const next = markAllScheduledHabitsComplete(prev, dk);
    setRoutine(next);
    // Гаптика і тост ПІСЛЯ no-op-гейта: тап, коли все вже відмічено, нічого
    // не змінив, і підтвердження було б хибним.
    if (next === prev) return;
    hapticSuccess();
    const markedIds = bulkMarkedHabitIds(prev, next, dk);
    showUndoToast(toast, {
      msg: `${BULK_DONE_MSG} ${markedIds.length}`,
      undoLabel: BULK_UNDO_LABEL,
      onUndo: () => {
        const base = loadRoutineState();
        const reverted = revertBulkMark(base, markedIds, dk);
        if (reverted === base) return;
        saveRoutineState(reverted);
        setRoutine(reverted);
        // Знята сьогодні відмітка не повертається автовідміткою до кінця доби
        // (П-13), як і при знятті рукою в UI.
        for (const id of markedIds) {
          noteManualCompletionChange(base, reverted, id, dk);
        }
      },
    });
    // Масова відмітка — «закрити день одним тапом», а не мотивований чекін.
    // Подія та сама, але `source: "bulk"` дозволяє виключити її зі знаменника
    // петлі. Стрік-поля свідомо null: приписати експозицію полумʼя одному
    // тапу означало б рахувати N чекінів як мотивовані одним показом.
    trackEvent(ANALYTICS_EVENTS.ROUTINE_HABIT_CHECKED, {
      state: "done",
      source: "bulk",
      day_key: dk,
      scope: "max_across_habits",
      saw_streak_surface: null,
      streak_days_at_checkin: null,
      ms_since_streak_shown: null,
      ...readSignalContext("routine"),
    });
  }, [startKey, endKey, setRoutine, toast]);
}
