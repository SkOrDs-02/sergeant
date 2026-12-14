import type { PoolClient } from "pg";
import type { SyncV2Op } from "../../../http/schemas.js";
import type { AppliedStatus } from "../syncV2-types.js";
import {
  applyIfNewer,
  assertRowUserId,
  queryOne,
  type ExistingUuidRow,
} from "../applySync-helpers.js";

const MAX_ALIAS_KEY = 200;
const MAX_EXERCISE_ID = 100;

/**
 * Памʼять зіставлень назв вправ з інших застосунків
 * (`fizruk_exercise_aliases`, міграція 185, спека
 * `docs/work/specs/hubchat-attachments.md` § Тренування). Рядок на назву:
 * `id` = нормалізована назва зі скріна, `exercise_id` = вправа Фізрука,
 * яку людина обрала для неї.
 *
 * Форма за зразком `applyFizrukExercisePrefs`: PK `(user_id, id)`, LWW по
 * `updated_at`, upsert скидає `deleted_at`, `delete` = soft-delete («забути
 * зіставлення»). Довжини перевіряються тут, до запису, щоб відмова була
 * осмисленою (`text_too_long`, `missing_exercise_id`), а не помилкою CHECK
 * у Postgres.
 */
export async function applyFizrukExerciseAliases(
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
  if (id.length > MAX_ALIAS_KEY) {
    return { status: "rejected", reason: "text_too_long" };
  }

  const exerciseId = row["exercise_id"];
  if (op.op !== "delete") {
    if (typeof exerciseId !== "string" || !exerciseId) {
      return { status: "rejected", reason: "missing_exercise_id" };
    }
    if (exerciseId.length > MAX_EXERCISE_ID) {
      return { status: "rejected", reason: "text_too_long" };
    }
  }

  const existing = await queryOne<ExistingUuidRow>(
    client,
    `SELECT user_id, updated_at, deleted_at FROM fizruk_exercise_aliases WHERE user_id = $1 AND id = $2`,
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
      `UPDATE fizruk_exercise_aliases
         SET deleted_at = $1, updated_at = $1
       WHERE user_id = $2 AND id = $3 AND updated_at < $1`,
      [clientTs, userId, id],
    );
  }

  return applyIfNewer(
    client,
    `INSERT INTO fizruk_exercise_aliases (id, user_id, exercise_id, updated_at, deleted_at)
     VALUES ($1, $2, $3, $4, NULL)
     ON CONFLICT (user_id, id) DO UPDATE
       SET exercise_id = EXCLUDED.exercise_id, updated_at = EXCLUDED.updated_at,
           deleted_at = NULL
       WHERE fizruk_exercise_aliases.updated_at < EXCLUDED.updated_at`,
    [id, userId, exerciseId, clientTs],
  );
}
