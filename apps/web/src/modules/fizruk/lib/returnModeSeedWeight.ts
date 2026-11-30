/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Вага старту вправи шаблону в режимі повернення (пауза понад поріг або свіже
 * зняття позначки травми). Той самий розрахунок, що в `programStartWeightKg`
 * (`hooks/useFizrukProgramStart.ts`): `computeNextSetAging` + `suggestNextSet`,
 * канон §6 і журнал 2026-08-31: «у режимі повернення вагу не підвищує».
 *
 * AI-DANGER: поза режимом повернення функція повертає `null`, і викликач бере
 * вагу минулого разу. У режимі повернення вага з історії НЕ сіється, лише
 * знижена підказка, інакше шаблон після пів року паузи пропонував би
 * старий максимум.
 */
import {
  collectStrengthSessionPoints,
  computeNextSetAging,
  epley1rmClamped,
  latestClearedInjuryAtForExercise,
  progressionTopSet,
  suggestNextSet,
  type InjuryMark,
} from "@sergeant/fizruk-domain";
import {
  collectExerciseHistory,
  type Workout,
} from "@sergeant/fizruk-domain/domain";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";

/**
 * `null`, коли режиму повернення немає; інакше вага старту (0, якщо підказки
 * немає, тоді вагу не сіємо).
 */
export function returnModeSeedWeightKg(
  exercise: RawExerciseDef,
  workouts: readonly Workout[],
  injuryMarks: readonly InjuryMark[],
  sourceWorkoutId: string | null,
): number | null {
  const source = sourceWorkoutId
    ? workouts.find((w) => w.id === sourceWorkoutId)
    : undefined;
  const item = source?.items?.find((it) => it.exerciseId === exercise.id);
  const top = progressionTopSet(item?.sets);
  if (!source || !top) return null;
  const aging = computeNextSetAging({
    lastBest1rm: epley1rmClamped(top),
    lastSessionAt: source.startedAt ?? null,
    sessions: collectStrengthSessionPoints(
      collectExerciseHistory(workouts, exercise.id),
    ),
    injuryClearedAt: latestClearedInjuryAtForExercise(exercise, injuryMarks),
  });
  if (!aging.returnMode) return null;
  const soft = suggestNextSet(top, { exercise, aging });
  return soft ? Math.max(0, soft.weightKg) : 0;
}
