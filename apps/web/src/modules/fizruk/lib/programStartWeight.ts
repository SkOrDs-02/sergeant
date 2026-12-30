/**
 * Last validated: 2026-12-06
 * Status: Active
 *
 * Вага першого підходу вправи програми. Спільна для старту програми з UI
 * (`useFizrukProgramStart`) і з чату (`start_workout` із `program_day`),
 * щоб обидва шляхи давали однакову вагу.
 *
 * Без режиму повернення: максимум останнього заняття з виконаними робочими підходами + крок програми. У режимі
 * повернення (пауза понад поріг або свіже зняття позначки травми) крок НЕ
 * додається, а вага береться з тієї самої підказки, що й у тренуванні
 * (`computeNextSetAging` + `suggestNextSet`): канон §6 і журнал 2026-08-31.
 */
import {
  collectStrengthSessionPoints,
  computeNextSetAging,
  epley1rmClamped,
  latestClearedInjuryAtForExercise,
  isWorkingSet,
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
  /** Легший тиждень: вага з минулого разу, без кроку програми. */
  lighterWeek = false,
): number {
  if (progressionKg <= 0) return 0;
  const history = collectExerciseHistory(workouts, ex.id);
  for (const { workout: lastWorkoutWithEx, item } of history) {
    // Старі записи могли містити тільки вагу без повторів і прапорця done.
    const sets = (item.sets ?? []).filter(
      (s) =>
        isWorkingSet(s, item) ||
        (s.done == null &&
          s.reps == null &&
          s.setType !== "warmup" &&
          (s.weightKg ?? 0) > 0),
    );
    if (!sets.length) continue;
    const maxWeight = Math.max(0, ...sets.map((s) => s.weightKg || 0));
    if (maxWeight <= 0) return 0;
    const top = progressionTopSet(sets);
    if (top) {
      const aging = computeNextSetAging({
        lastBest1rm: epley1rmClamped(top),
        lastSessionAt: lastWorkoutWithEx.startedAt ?? null,
        sessions: collectStrengthSessionPoints(history),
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
    return Math.round((maxWeight + (lighterWeek ? 0 : progressionKg)) * 2) / 2;
  }
  return 0;
}
