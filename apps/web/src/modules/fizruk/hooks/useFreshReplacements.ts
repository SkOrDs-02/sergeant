/**
 * Last validated: 2026-12-29
 * Status: Active
 */
import { useMemo } from "react";
import { pickFreshReplacements, type Workout } from "@sergeant/fizruk-domain";
import type {
  InjurySiteId,
  RawExerciseDef,
} from "@sergeant/fizruk-domain/data";
import {
  findProgramById,
  itemUsesSetRows,
  PROGRAM_EQUIPMENT_ALLOWED,
} from "@sergeant/fizruk-domain/domain";
import { isSetDone } from "../components/workouts/WorkoutSetRow";
import { hasCountedProgress } from "../lib/sessionItemOps";
import { useExerciseCatalog } from "./useExerciseCatalog";
import { useExerciseMeasurePrefs } from "./useExerciseMeasurePrefs";

const NONE: ReadonlyMap<string, RawExerciseDef> = new Map();

/**
 * Свіжі заміни для втомлених вправ живої сесії програми (спека
 * `fizruk-tired-exercise-swap.md`). Поза програмою порожньо: шаблон людина
 * склала сама, а на Огляді для нього вже є свіжіший варіант.
 */
export function useFreshReplacements({
  workout,
  recBy,
  injurySites,
  doneExerciseIds,
}: {
  workout: Workout;
  recBy: Record<string, unknown>;
  injurySites: ReadonlySet<InjurySiteId>;
  doneExerciseIds: readonly string[];
}): ReadonlyMap<string, RawExerciseDef> {
  const { exercises } = useExerciseCatalog();
  const { prefs: measurePrefs } = useExerciseMeasurePrefs();
  const { items, endedAt } = workout;
  const program = findProgramById(workout.programRef?.programId);
  return useMemo(() => {
    if (!program || endedAt) return NONE;
    return pickFreshReplacements(items ?? [], exercises, {
      by: recBy as Parameters<typeof pickFreshReplacements>[2]["by"],
      injurySites,
      doneExerciseIds,
      measurePrefs,
      allowedEquipment:
        program.equipment === "gym"
          ? null
          : PROGRAM_EQUIPMENT_ALLOWED[program.equipment],
      canReplace: (item) =>
        !hasCountedProgress(
          item,
          (set) => isSetDone(set, item),
          itemUsesSetRows(item),
        ),
    });
  }, [
    program,
    endedAt,
    items,
    exercises,
    recBy,
    injurySites,
    doneExerciseIds,
    measurePrefs,
  ]);
}
