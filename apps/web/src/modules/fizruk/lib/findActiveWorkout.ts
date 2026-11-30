/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Єдиний детектор «активного» тренування для всіх шляхів старту (Огляд,
 * `FizrukApp`, оркестратор «Тренувань»): незавершене тренування, на яке
 * вказує вказівник сесії; без вказівника (стертий) - перше незавершене.
 * Три різні детектори (перше незавершене / вказівник із фолбеком / лише
 * вказівник) давали те, що Огляд без вказівника стартував друге активне без
 * діалогу конфлікту.
 */
import type { Workout } from "@sergeant/fizruk-domain";

export function findActiveWorkout(
  workouts: readonly Workout[] | null | undefined,
  activeWorkoutId: string | null | undefined,
): Workout | null {
  const list = workouts ?? [];
  const byPointer = activeWorkoutId
    ? list.find((w) => w && w.id === activeWorkoutId && !w.endedAt)
    : undefined;
  return byPointer ?? list.find((w) => w && !w.endedAt) ?? null;
}
