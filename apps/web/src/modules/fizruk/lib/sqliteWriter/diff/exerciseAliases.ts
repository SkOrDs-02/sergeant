/**
 * Дифф памʼяті зіставлень назв вправ (`fizruk_exercise_aliases`, міграція
 * 185, спека `docs/work/specs/hubchat-attachments.md`, PR-3).
 *
 * Рядок на назву: `id` = нормалізована назва зі скріна, `exerciseId` = id
 * вправи. Зникнення рядка = soft-delete.
 */

import { diffArray } from "./diffArray";

export interface FizrukExerciseAliasSnapshot {
  readonly id: string;
  readonly exerciseId: string;
}

export interface ExerciseAliasUpsertOp {
  readonly kind: "exercise-alias-upsert";
  readonly alias: FizrukExerciseAliasSnapshot;
}

export interface ExerciseAliasDeleteOp {
  readonly kind: "exercise-alias-delete";
  readonly aliasKey: string;
}

export type ExerciseAliasOp = ExerciseAliasUpsertOp | ExerciseAliasDeleteOp;

export function diffExerciseAliasesOps(
  prev: readonly FizrukExerciseAliasSnapshot[] | undefined,
  next: readonly FizrukExerciseAliasSnapshot[] | undefined,
): ExerciseAliasOp[] {
  const ops: ExerciseAliasOp[] = [];
  diffArray(
    prev ?? [],
    next ?? [],
    (a) => a.id,
    (a, b) => a.exerciseId !== b.exerciseId,
    (a) => ops.push({ kind: "exercise-alias-upsert", alias: a }),
    (id) => ops.push({ kind: "exercise-alias-delete", aliasKey: id }),
  );
  return ops;
}
