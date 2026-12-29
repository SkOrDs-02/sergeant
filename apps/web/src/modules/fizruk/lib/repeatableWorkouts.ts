/**
 * Last validated: 2026-12-29
 * Status: Active
 *
 * Що пропонувати в «Повторити минуле»: завершені тренування з вправами,
 * новіші першими. «Швидкий запис» і «Заняття й час» не пропонуються: вони
 * мають власний короткий шлях і плану підходів не несуть.
 */
import { ACTIVITY_EXERCISE_ID_PREFIX } from "@sergeant/fizruk-domain";
import type { Workout } from "@sergeant/fizruk-domain";
import { isQuickLogWorkout } from "./workoutHistoryRow";

/** Старіші лишаються в «Історії», куди веде посилання під списком. */
const LIMIT = 15;

export function repeatableWorkouts(
  workouts: readonly Workout[] | null | undefined,
): Workout[] {
  return (workouts ?? [])
    .filter(
      (w) =>
        w.endedAt &&
        !isQuickLogWorkout(w) &&
        (w.items || []).some(
          (i) => !i.exerciseId?.startsWith(ACTIVITY_EXERCISE_ID_PREFIX),
        ),
    )
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, LIMIT);
}
