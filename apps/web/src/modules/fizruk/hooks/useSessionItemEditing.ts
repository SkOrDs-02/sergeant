/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { replaceEqualDeep } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import {
  recoveryConflictsForExercise,
  type WorkoutGroup,
  type WorkoutItem,
} from "@sergeant/fizruk-domain";
import type { InjurySiteId } from "@sergeant/fizruk-domain/data";
import { workoutItemUndo } from "../lib/workoutItemUndo";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { useAnnounce } from "@shared/components/ui/ScreenReaderAnnouncer";
import { currentExerciseMeasurePrefs } from "../lib/exerciseMeasurePrefsCache";
import {
  moveBlockedReason,
  moveSessionItem,
  replaceSessionItem,
  type ReplacementExercise,
  type WorkoutPatch,
} from "../lib/sessionItemOps";
import { messages } from "@shared/i18n/uk";

const copy = messages.fizruk.sessionReorder;

export interface UseSessionItemEditingArgs {
  workoutId: string;
  items: readonly WorkoutItem[];
  recBy: Record<string, unknown>;
  injurySites: ReadonlySet<InjurySiteId>;
  updateWorkout: (id: string, patch: WorkoutPatch) => void;
  /** Тренування завершено: «Повернути» після заміни вже не діє. */
  endedAt?: string | null | undefined;
}

/**
 * Порядок і заміна вправи в живій сесії. Обидві дії пишуть тренування ОДНИМ
 * записом (`updateWorkout`); порядок пише `items` разом із `groups`
 * (ті пересортовані за порядком), заміна лише `items`, `programRef` не чіпаємо.
 */
export function useSessionItemEditing({
  workoutId,
  items,
  recBy,
  injurySites,
  updateWorkout,
  endedAt,
}: UseSessionItemEditingArgs) {
  const endedRef = useRef(endedAt);
  useEffect(() => {
    endedRef.current = endedAt;
  }, [endedAt]);
  const toast = useToast();
  const replacements = useRef(
    new Map<string, { item: WorkoutItem; toastId: number }>(),
  );
  useEffect(() => {
    for (const [id, pending] of replacements.current) {
      const current = items.find((item) => item.id === id);
      if (!endedAt && replaceEqualDeep(pending.item, current) === pending.item)
        continue;
      replacements.current.delete(id);
      toast.dismiss(pending.toastId);
    }
  }, [items, endedAt, toast]);
  const { announce } = useAnnounce();

  const moveItem = useCallback(
    (
      itemId: string,
      direction: -1 | 1,
      groups: readonly WorkoutGroup[] = [],
    ) => {
      if (moveBlockedReason(items, groups, itemId, direction)) return;
      const from = items.findIndex((x) => x.id === itemId);
      const next = moveSessionItem(items, groups, itemId, direction);
      const to = next.items.findIndex((x) => x.id === itemId);
      // Один запис: порядок і `groups[].itemIds` (за порядком `items`) разом.
      updateWorkout(
        workoutId,
        groups.length > 0
          ? { items: next.items, groups: next.groups }
          : { items: next.items },
      );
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
          primaryGroup: exercise.primaryGroup,
          muscles: {
            primary: exercise.muscles?.primary ?? [],
            secondary: exercise.muscles?.secondary ?? [],
          },
        },
        recBy as Parameters<typeof recoveryConflictsForExercise>[1],
        injurySites,
      );
      const next = replaceSessionItem(
        items,
        itemId,
        exercise,
        currentExerciseMeasurePrefs(),
      );
      const replacement = next.find((item) => item.id === itemId);
      if (!replacement) return;
      updateWorkout(workoutId, { items: next });
      if (cf.injury.blocked) toast.warning(copy.injuryReplaceWarning);
      const original = items.find((item) => item.id === itemId);
      const restore = workoutItemUndo((current) => {
        if (!original || current.endedAt) return null;
        const index = current.items.findIndex((item) => item.id === itemId);
        // Після виходу на хаб дані можуть прийти з SQLite з іншими посиланнями.
        if (replaceEqualDeep(replacement, current.items[index]) !== replacement)
          return null;
        const restored = [...current.items];
        restored[index] = original;
        return { items: restored };
      });
      const previous = replacements.current.get(itemId);
      if (previous) toast.dismiss(previous.toastId);
      const toastId = showUndoToast(toast, {
        msg: copy.replacedToast,
        onUndo: () => {
          if (endedRef.current || !original) return;
          updateWorkout(workoutId, restore);
        },
      });
      replacements.current.set(itemId, { item: replacement, toastId });
    },
    [injurySites, items, recBy, toast, updateWorkout, workoutId],
  );

  return { moveItem, replaceItem };
}
