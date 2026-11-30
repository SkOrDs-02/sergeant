/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Рядки групи «Час і дистанція» PR-борду: домен (`collectMeasureRecords`) +
 * назви й поточний тип вправи з каталогу та памʼяті людини.
 */
import {
  collectMeasureRecords,
  resolveExerciseMeasure,
  type ExerciseMeasurePrefs,
  type MeasureExerciseLike,
  type MeasureRecord,
  type RecordWorkoutLike,
} from "@sergeant/fizruk-domain/domain";

export interface CatalogExerciseLike extends MeasureExerciseLike {
  readonly id: string;
  readonly name?: { uk?: string | undefined; en?: string | undefined } | null;
}

export interface MeasureRecordRow {
  id: string;
  name: string;
  record: MeasureRecord;
}

export function buildMeasureRecordRows(
  workouts:
    readonly (RecordWorkoutLike | null | undefined)[] | null | undefined,
  exercises: readonly CatalogExerciseLike[] | null | undefined,
  prefs: ExerciseMeasurePrefs,
): MeasureRecordRow[] {
  const byId = new Map((exercises ?? []).map((e) => [e.id, e]));
  return collectMeasureRecords(workouts, {
    measureOf: (id) => {
      const ex = byId.get(id);
      return ex ? resolveExerciseMeasure(ex, prefs) : undefined;
    },
  }).map((r) => {
    const ex = byId.get(r.exerciseId);
    return {
      id: r.exerciseId,
      name: ex?.name?.uk || ex?.name?.en || r.nameUk || r.exerciseId,
      record: r.record,
    };
  });
}
