/**
 * Dual-write памʼяті зіставлень назв вправ (`fizruk_exercise_aliases`,
 * міграція 185 / клієнтська 013, спека `hubchat-attachments.md`, PR-3).
 * Той самий устрій, що `adapter.exercisePrefs.ts`: LWW-upsert зі скиданням
 * `deleted_at`, soft-delete, outbox-рядок із тим самим `id`.
 *
 * AI-NOTE: старий сервер таблиці не знає й відповідає `retry /
 * unknown_table`; оп чекає деплою бекенду без втрати даних.
 */

import {
  buildLwwUpsert,
  type DualWriteRuntime,
} from "@sergeant/dualwrite-core";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { enqueueOutboxUpsert } from "../../../../core/syncEngine/enqueueOutboxUpsert.js";
import type { FizrukExerciseAliasSnapshot } from "./diff/index.js";

export const EXERCISE_ALIAS_UPSERT_SQL = buildLwwUpsert({
  table: "fizruk_exercise_aliases",
  insertClause: `INSERT INTO fizruk_exercise_aliases
           (id, user_id, exercise_id, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["user_id", "id"],
  updateColumns: [
    { column: "exercise_id" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 9,
  setIndent: 11,
  alignSetColumns: false,
});

export const EXERCISE_ALIAS_SOFT_DELETE_SQL = `UPDATE fizruk_exercise_aliases
            SET deleted_at = ?, updated_at = ?
          WHERE user_id = ?
            AND id = ?
            AND updated_at < ?`;

export async function upsertExerciseAlias(
  client: SqliteMigrationClient,
  alias: FizrukExerciseAliasSnapshot,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(EXERCISE_ALIAS_UPSERT_SQL, [
    alias.id,
    userId,
    alias.exerciseId,
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "fizruk_exercise_aliases",
    op: "insert",
    row: { id: alias.id, user_id: userId, exercise_id: alias.exerciseId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}

export async function softDeleteExerciseAlias(
  client: SqliteMigrationClient,
  aliasKey: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(EXERCISE_ALIAS_SOFT_DELETE_SQL, [
    clientTs,
    clientTs,
    userId,
    aliasKey,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "fizruk_exercise_aliases",
    op: "delete",
    row: { id: aliasKey, user_id: userId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}
