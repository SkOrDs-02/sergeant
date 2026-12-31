/** Status: Active. Запис власних вправ і синхронізація. */
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import type { DualWriteRuntime } from "@sergeant/dualwrite-core";
import { enqueueOutboxUpsert } from "../../../../core/syncEngine/enqueueOutboxUpsert.js";
import type { FizrukCustomExerciseSnapshot } from "./diff/index.js";
import {
  CUSTOM_EXERCISE_DELETE_SQL,
  CUSTOM_EXERCISE_UPSERT_SQL,
} from "./adapter.sql.js";
export async function upsertCustomExercise(
  client: SqliteMigrationClient,
  exercise: FizrukCustomExerciseSnapshot,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  const dataJson = JSON.stringify(exercise);
  await client.run(CUSTOM_EXERCISE_UPSERT_SQL, [
    exercise.id,
    userId,
    dataJson,
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "fizruk_custom_exercises",
    op: "insert",
    row: {
      id: exercise.id,
      user_id: userId,
      data_json: dataJson,
      created_at: clientTs,
      deleted_at: null,
    },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}

export async function softDeleteCustomExercise(
  client: SqliteMigrationClient,
  exerciseId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(CUSTOM_EXERCISE_DELETE_SQL, [
    clientTs,
    clientTs,
    exerciseId,
    userId,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "fizruk_custom_exercises",
    op: "delete",
    row: { id: exerciseId, user_id: userId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}
