/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { useCallback } from "react";
import {
  recoveryConflictsForExercise,
  type Workout,
  type WorkoutItem,
} from "@sergeant/fizruk-domain";
import type { InjurySiteId } from "@sergeant/fizruk-domain/data";
import { useToast } from "@shared/hooks/useToast";
import { useAnnounce } from "@shared/components/ui/ScreenReaderAnnouncer";
import { currentExerciseMeasurePrefs } from "../lib/exerciseMeasurePrefsCache";
import {
  moveSessionItem,
  replaceSessionItem,
  type ReplacementExercise,
} from "../lib/sessionItemOps";
import { sessionReorderCopy as copy } from "../lib/sessionReorderCopy";

export interface UseSessionItemEditingArgs {
  workoutId: string;
  items: readonly WorkoutItem[];
  recBy: Record<string, unknown>;
  injurySites: ReadonlySet<InjurySiteId>;
  updateWorkout: (id: string, patch: Partial<Workout>) => void;
}

/**
 * Порядок і заміна вправи в живій сесії. Обидві дії пишуть тренування ОДНИМ
 * записом (`updateWorkout(id, { items })`), `groups` і `programRef` не
 * чіпають: групи тримають `item.id`, а він при переміщенні й заміні той самий.
 */
export function useSessionItemEditing({
  workoutId,
  items,
  recBy,
  injurySites,
  updateWorkout,
}: UseSessionItemEditingArgs) {
  const toast = useToast();
  const { announce } = useAnnounce();

  const moveItem = useCallback(
    (itemId: string, direction: -1 | 1) => {
      const from = items.findIndex((x) => x.id === itemId);
      const to = from + direction;
      if (from < 0 || to < 0 || to >= items.length) return;
      updateWorkout(workoutId, {
        items: moveSessionItem(items, itemId, direction),
      });
      announce(
        `${items[from]?.nameUk}: ${copy.position} ${to + 1} ${copy.of} ${items.length}`,
      );
    },
    [announce, items, updateWorkout, workoutId],
  );

  const replaceItem = useCallback(
    (itemId: string, exercise: ReplacementExercise) => {
      // Той самий чек, що й при додаванні вправи в сесію: біль у зоні це
      // попередження, а не заборона (канон fizruk.md §5), вправа ставиться.
      const cf = recoveryConflictsForExercise(
        {
          exerciseId: exercise.id,
          muscles: {
            primary: exercise.muscles?.primary ?? [],
            secondary: exercise.muscles?.secondary ?? [],
          },
        },
        recBy as Parameters<typeof recoveryConflictsForExercise>[1],
        injurySites,
      );
      updateWorkout(workoutId, {
        items: replaceSessionItem(
          items,
          itemId,
          exercise,
          currentExerciseMeasurePrefs(),
        ),
      });
      if (cf.injury.blocked) toast.warning(copy.injuryReplaceWarning);
      else toast.success(copy.replacedToast);
    },
    [injurySites, items, recBy, toast, updateWorkout, workoutId],
  );

  return { moveItem, replaceItem };
}
