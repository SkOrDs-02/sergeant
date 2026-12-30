/**
 * Дифф нотаток до вправ (`fizruk_exercise_notes`, міграція 192, спека
 * `docs/work/specs/fizruk-warmup-notes-program-weeks.md`, § 2). Рядок на
 * вправу: `id` = id вправи. Зникнення рядка = soft-delete.
 */

import { diffArray } from "./diffArray";

export interface FizrukExerciseNoteSnapshot {
  readonly id: string;
  readonly note: string;
}

export interface ExerciseNoteUpsertOp {
  readonly kind: "exercise-note-upsert";
  readonly note: FizrukExerciseNoteSnapshot;
}

export interface ExerciseNoteDeleteOp {
  readonly kind: "exercise-note-delete";
  readonly exerciseId: string;
}

export function diffExerciseNotesOps(
  prev: readonly FizrukExerciseNoteSnapshot[] | undefined,
  next: readonly FizrukExerciseNoteSnapshot[] | undefined,
): Array<ExerciseNoteUpsertOp | ExerciseNoteDeleteOp> {
  const ops: Array<ExerciseNoteUpsertOp | ExerciseNoteDeleteOp> = [];
  diffArray(
    prev ?? [],
    next ?? [],
    (n) => n.id,
    (a, b) => a.note !== b.note,
    (n) => ops.push({ kind: "exercise-note-upsert", note: n }),
    (id) => ops.push({ kind: "exercise-note-delete", exerciseId: id }),
  );
  return ops;
}
