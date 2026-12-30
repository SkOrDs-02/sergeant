import type { PoolClient } from "pg";
import type { SyncV2Op } from "../../../http/schemas.js";
import type { AppliedStatus } from "../syncV2-types.js";
import {
  applyIfNewer,
  assertRowUserId,
  queryOne,
  type ExistingUuidRow,
} from "../applySync-helpers.js";

/** Дзеркало CHECK у міграції 192 і межі поля вводу у вебі. */
const NOTE_MAX_LENGTH = 200;

/**
 * Постійна нотатка людини до вправи (`fizruk_exercise_notes`, міграція 192,
 * спека `docs/work/specs/fizruk-warmup-notes-program-weeks.md`, § 2). Рядок
 * на вправу: `id` = id вправи каталогу чи власної.
 *
 * Форма за зразком `applyFizrukExercisePrefs`: PK `(user_id, id)`, LWW по
 * `updated_at`, upsert скидає `deleted_at`, `delete` = soft-delete. Порожній
 * чи задовгий текст відхиляється до запису (`invalid_note`).
 */
export async function applyFizrukExerciseNotes(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
): Promise<AppliedStatus> {
  const row = op.row;
  const userReject = assertRowUserId(row, userId);
  if (userReject) return userReject;

  const id = typeof row["id"] === "string" && row["id"] ? row["id"] : null;
  if (!id) return { status: "rejected", reason: "missing_id" };

  const note = row["note"];
  if (
    op.op !== "delete" &&
    (typeof note !== "string" ||
      note.trim() === "" ||
      note.length > NOTE_MAX_LENGTH)
  ) {
    return { status: "rejected", reason: "invalid_note" };
  }

  const existing = await queryOne<ExistingUuidRow>(
    client,
    `SELECT user_id, updated_at, deleted_at FROM fizruk_exercise_notes WHERE user_id = $1 AND id = $2`,
    [userId, id],
  );
  if (existing) {
    if (existing.user_id !== userId) {
      return { status: "rejected", reason: "fk_violation" };
    }
    if (existing.updated_at.getTime() >= clientTs.getTime()) {
      return { status: "rejected", reason: "lww_conflict" };
    }
  }

  if (op.op === "delete") {
    if (!existing) return { status: "rejected", reason: "not_found" };
    return applyIfNewer(
      client,
      `UPDATE fizruk_exercise_notes
         SET deleted_at = $1, updated_at = $1
       WHERE user_id = $2 AND id = $3 AND updated_at < $1`,
      [clientTs, userId, id],
    );
  }

  return applyIfNewer(
    client,
    `INSERT INTO fizruk_exercise_notes (id, user_id, note, updated_at, deleted_at)
     VALUES ($1, $2, $3, $4, NULL)
     ON CONFLICT (user_id, id) DO UPDATE
       SET note = EXCLUDED.note, updated_at = EXCLUDED.updated_at,
           deleted_at = NULL
       WHERE fizruk_exercise_notes.updated_at < EXCLUDED.updated_at`,
    [id, userId, note, clientTs],
  );
}
