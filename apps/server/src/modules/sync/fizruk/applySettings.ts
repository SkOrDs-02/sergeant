import type { PoolClient } from "pg";
import type { SyncV2Op } from "../../../http/schemas.js";
import type { AppliedStatus } from "../syncV2-types.js";
import {
  applyIfNewer,
  assertRowUserId,
  queryOne,
  type ExistingUuidRow,
} from "../applySync-helpers.js";

/** Дзеркало CHECK у міграції 196. */
const VALUE_MAX_LENGTH = 2000;
const ID_MAX_LENGTH = 200;

function isJsonValue(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > VALUE_MAX_LENGTH) {
    return false;
  }
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Вибір людини у Фізруку (`fizruk_settings`, міграція 196, спека
 * `docs/work/specs/fizruk-ten-improvements.md`, § Спільне сховище): `id` = ключ
 * налаштування, `value` = JSON-рядок, зміст якого читає клієнт.
 *
 * PK `(user_id, id)`, LWW по `updated_at`, upsert скидає `deleted_at`,
 * `delete` = soft-delete.
 */
export async function applyFizrukSettings(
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
  if (id.length > ID_MAX_LENGTH) {
    return { status: "rejected", reason: "invalid_setting" };
  }

  const value = row["value"];
  if (op.op !== "delete" && !isJsonValue(value)) {
    return { status: "rejected", reason: "invalid_setting" };
  }

  const existing = await queryOne<ExistingUuidRow>(
    client,
    `SELECT user_id, updated_at, deleted_at FROM fizruk_settings WHERE user_id = $1 AND id = $2`,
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
      `UPDATE fizruk_settings
         SET deleted_at = $1, updated_at = $1
       WHERE user_id = $2 AND id = $3 AND updated_at < $1`,
      [clientTs, userId, id],
    );
  }

  return applyIfNewer(
    client,
    `INSERT INTO fizruk_settings (id, user_id, value, updated_at, deleted_at)
     VALUES ($1, $2, $3, $4, NULL)
     ON CONFLICT (user_id, id) DO UPDATE
       SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at,
           deleted_at = NULL
       WHERE fizruk_settings.updated_at < EXCLUDED.updated_at`,
    [id, userId, value, clientTs],
  );
}
