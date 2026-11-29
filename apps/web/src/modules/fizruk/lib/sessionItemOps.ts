/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чисті операції над списком вправ сесії: порядок і заміна. Групи
 * (`Workout.groups`) посилаються на вправи за `item.id`, тому обидві
 * операції лишають id рядка незмінним: група не ламається, порядок у
 * `groups[].itemIds` не залежить від порядку в `items`.
 */
import {
  type ExerciseMeasurePrefs,
  type WorkoutItem,
} from "@sergeant/fizruk-domain";
import { exerciseItemSeed } from "./exerciseItemSeed";

/** Мінімальний зріз вправи каталогу для побудови рядка сесії. */
export interface ReplacementExercise {
  id: string;
  name?: { uk?: string; en?: string } | undefined;
  primaryGroup?: string | undefined;
  muscles?:
    | { primary?: string[] | undefined; secondary?: string[] | undefined }
    | undefined;
  measure?: string | undefined;
}

/** Новий масив із вправою на одну позицію вгору (-1) чи вниз (+1). */
export function moveSessionItem(
  items: readonly WorkoutItem[],
  itemId: string,
  direction: -1 | 1,
): WorkoutItem[] {
  const from = items.findIndex((x) => x.id === itemId);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= items.length) return [...items];
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(to, 0, moved);
  return next;
}

/** У вправи є хоч один зарахований підхід: замінювати її не можна. */
export function hasCountedProgress(
  item: WorkoutItem,
  isDone: (set: NonNullable<WorkoutItem["sets"]>[number]) => boolean,
  usesSetRows: boolean,
): boolean {
  if (usesSetRows) return (item.sets ?? []).some(isDone);
  return Boolean(item.durationSec || item.distanceM);
}

/**
 * Замінює вправу на місці: id і позиція ті самі (членство в суперсеті
 * зберігається), решта полів засівається так само, як при додаванні.
 */
export function replaceSessionItem(
  items: readonly WorkoutItem[],
  itemId: string,
  exercise: ReplacementExercise,
  prefs?: ExerciseMeasurePrefs | null,
): WorkoutItem[] {
  const seed = exerciseItemSeed(exercise, prefs);
  return items.map((it) =>
    it.id === itemId
      ? ({
          id: it.id,
          exerciseId: exercise.id,
          nameUk: exercise.name?.uk || exercise.name?.en || exercise.id,
          primaryGroup: exercise.primaryGroup ?? "",
          musclesPrimary: exercise.muscles?.primary ?? [],
          musclesSecondary: exercise.muscles?.secondary ?? [],
          ...seed,
        } as WorkoutItem)
      : it,
  );
}
