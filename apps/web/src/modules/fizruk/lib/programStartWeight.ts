/**
 * Last validated: 2026-12-06
 * Status: Active
 *
 * Вага першого підходу вправи програми. Спільна для старту програми з UI
 * (`useFizrukProgramStart`) і з чату (`start_workout` із `program_day`),
 * щоб обидва шляхи давали однакову вагу.
 *
 * Без режиму повернення: максимум останньої сесії + крок програми. У режимі
 * повернення (пауза понад поріг або свіже зняття позначки травми) крок НЕ
 * додається, а вага береться з тієї самої підказки, що й у тренуванні
 * (`computeNextSetAging` + `suggestNextSet`): канон §6 і журнал 2026-08-31.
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
import { findExerciseById } from "@sergeant/fizruk-domain/data";

export interface ProgramStartExercise {
  id: string;
  name?: { uk?: string; en?: string };
  primaryGroup?: string;
  muscles?: { primary?: string[]; secondary?: string[] };
}

export function programStartWeightKg(
  ex: ProgramStartExercise,
  workouts: readonly Workout[],
  progressionKg: number,
  injuryMarks: readonly InjuryMark[],
): number {
  if (progressionKg <= 0) return 0;
  const lastWorkoutWithEx = workouts.find((wo) =>
    (wo.items || []).some((it) => it.exerciseId === ex.id),
  );
  if (!lastWorkoutWithEx) return 0;
  const item = lastWorkoutWithEx.items?.find((it) => it.exerciseId === ex.id);
  const maxWeight = Math.max(
    0,
    ...(item?.sets || []).map((s) => s.weightKg || 0),
  );
  if (maxWeight <= 0) return 0;

  const top = progressionTopSet(item?.sets);
  if (top) {
    const aging = computeNextSetAging({
      lastBest1rm: epley1rmClamped(top),
      lastSessionAt: lastWorkoutWithEx.startedAt ?? null,
      sessions: collectStrengthSessionPoints(
        collectExerciseHistory(workouts, ex.id),
      ),
      injuryClearedAt: latestClearedInjuryAtForExercise(ex, injuryMarks),
    });
    if (aging.returnMode) {
      const soft = suggestNextSet(top, {
        exercise: findExerciseById(ex.id) ?? ex,
        aging,
      });
      return soft ? Math.min(soft.weightKg, maxWeight) : maxWeight;
    }
  }
  return Math.round((maxWeight + progressionKg) * 2) / 2;
}
