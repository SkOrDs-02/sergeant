import type { Dispatch, SetStateAction } from "react";
import type { ToastApi } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { fillName } from "./fillName";
import { loadRoutineState, setHabitArchived } from "./routineStorage";
import type { Habit, RoutineState } from "./types";

const COPY = messages.routine.habitsTab;
const lastToastByHabit = new Map<string, number>();

/**
 * Підказка «в архіві» / «відновлено» з «Повернути». Картка звички й Архів
 * ділять її, щоб дві протилежні підказки про одну звичку не стояли поруч.
 */
export function showHabitArchiveToast(
  toast: ToastApi,
  habit: Pick<Habit, "id" | "name">,
  archived: boolean,
  setRoutine: Dispatch<SetStateAction<RoutineState>>,
): void {
  const previous = lastToastByHabit.get(habit.id);
  if (previous !== undefined) toast.dismiss(previous);
  lastToastByHabit.set(
    habit.id,
    showUndoToast(toast, {
      msg: fillName(archived ? COPY.archived : COPY.restored, habit.name),
      onUndo: () =>
        setRoutine(setHabitArchived(loadRoutineState(), habit.id, !archived)),
    }),
  );
}
