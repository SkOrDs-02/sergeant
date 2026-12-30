/**
 * Dual-write нотатки до вправи (`fizruk_exercise_notes`, міграція 192 /
 * клієнтська 014). Той самий устрій, що `adapter.exercisePrefs.ts`:
 * LWW-upsert зі скиданням `deleted_at`, soft-delete, outbox-рядок із тим
 * самим `id` (= id вправи).
 *
 * AI-NOTE: старий сервер таблиці не знає. Клієнт шле `sync_protocol` 6, тож
 * такий оп отримує `retry / unknown_table` і чекає деплою бекенду.
 */

import {
  buildLwwUpsert,
  type DualWriteRuntime,
} from "@sergeant/dualwrite-core";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { enqueueOutboxUpsert } from "../../../../core/syncEngine/enqueueOutboxUpsert.js";
import type {
  ExerciseNoteDeleteOp,
  ExerciseNoteUpsertOp,
  FizrukExerciseNoteSnapshot,
} from "./diff/index.js";

const EXERCISE_NOTE_UPSERT_SQL = buildLwwUpsert({
  table: "fizruk_exercise_notes",
  insertClause: `INSERT INTO fizruk_exercise_notes
           (id, user_id, note, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["user_id", "id"],
  updateColumns: [
    { column: "note" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 9,
  setIndent: 11,
  alignSetColumns: false,
});

const EXERCISE_NOTE_SOFT_DELETE_SQL = `UPDATE fizruk_exercise_notes
            SET deleted_at = ?, updated_at = ?
          WHERE user_id = ?
            AND id = ?
            AND updated_at < ?`;

async function upsertExerciseNote(
  client: SqliteMigrationClient,
  note: FizrukExerciseNoteSnapshot,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(EXERCISE_NOTE_UPSERT_SQL, [
    note.id,
    userId,
    note.note,
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "fizruk_exercise_notes",
    op: "insert",
    row: { id: note.id, user_id: userId, note: note.note },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}

async function softDeleteExerciseNote(
  client: SqliteMigrationClient,
  exerciseId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(EXERCISE_NOTE_SOFT_DELETE_SQL, [
    clientTs,
    clientTs,
    userId,
    exerciseId,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "fizruk_exercise_notes",
    op: "delete",
    row: { id: exerciseId, user_id: userId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}

/** Обробники для `adapter.ts`; тут, а не там, через `max-lines: 600`. */
export const exerciseNoteHandlers = {
  "exercise-note-upsert": async (
    client: SqliteMigrationClient,
    op: ExerciseNoteUpsertOp,
    rt: DualWriteRuntime,
  ) => {
    await upsertExerciseNote(client, op.note, rt);
    return "applied" as const;
  },
  "exercise-note-delete": async (
    client: SqliteMigrationClient,
    op: ExerciseNoteDeleteOp,
    rt: DualWriteRuntime,
  ) => {
    await softDeleteExerciseNote(client, op.exerciseId, rt);
    return "applied" as const;
  },
};
