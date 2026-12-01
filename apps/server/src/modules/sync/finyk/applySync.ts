/* eslint-disable no-restricted-syntax -- Every templated client.query() in this
   file interpolates only SQL *identifiers* (`${table}`, `${extColumn}`) sourced
   from the trusted internal sync table/column registry — never user input — while
   all values flow through $N bind-params. SQL identifiers cannot use $N
   placeholders, so the template is the only option. Mirrors the documented
   exemptions in logRetention/archivePoller.ts and modules/sync/audit.ts. */
import type { PoolClient } from "pg";
import type { SyncV2Op } from "../../../http/schemas.js";
import { parseOptionalDate, toJsonbParam } from "../syncV2-core.js";
import type { AppliedStatus } from "../syncV2-types.js";
import { applyIfNewer, readJsonbField } from "../applySync-helpers.js";
import { applyFinykPrefsDelta } from "./applyPrefsDelta.js";
import {
  FINYK_PREFS_DELTA_FIELD,
  FINYK_PREFS_META_KEY,
  hasMeta,
  parseFinykPrefsDelta,
} from "./prefsMerge.js";

// data-15: soft-delete-таблиці без UUID-PK живуть в окремому модулі
// (`max-lines`, Hard Rule #18); реекспорт тримає імпорти реєстру незмінними.
export {
  applyFinykNetworthHistory,
  applyFinykPerTxJsonbArray,
  applyFinykTxCategories,
} from "./applyTxMappings.js";

export async function applyFinykTombstone(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
  table: "finyk_hidden_accounts" | "finyk_hidden_transactions",
  extColumn: "account_id" | "transaction_id",
): Promise<AppliedStatus> {
  const row = op.row;
  const extId = typeof row[extColumn] === "string" ? row[extColumn] : null;
  if (!extId) return { status: "rejected", reason: "missing_ext_id" };

  if (row["user_id"] == null) {
    return { status: "rejected", reason: "missing_user_id" };
  }
  if (row["user_id"] !== userId) {
    return { status: "rejected", reason: "user_id_mismatch" };
  }

  const existing = await client.query<{
    updated_at: Date;
    deleted_at: Date | null;
  }>(
    `SELECT updated_at, deleted_at FROM ${table} WHERE user_id = $1 AND ${extColumn} = $2`,
    [userId, extId],
  );
  if (existing.rows.length > 0) {
    if (existing!.rows[0]!.updated_at.getTime() >= clientTs.getTime()) {
      return { status: "rejected", reason: "lww_conflict" };
    }
  }

  if (op.op === "delete") {
    if (existing.rows.length === 0) {
      return { status: "rejected", reason: "not_found" };
    }
    return applyIfNewer(
      client,
      `UPDATE ${table}
         SET deleted_at = $1, updated_at = $1
       WHERE user_id = $2 AND ${extColumn} = $3 AND updated_at < $1`,
      [clientTs, userId, extId],
    );
  }

  const createdAt = parseOptionalDate(row["created_at"]);
  if (createdAt === "invalid") {
    return { status: "rejected", reason: "invalid_created_at" };
  }
  const deletedAt = parseOptionalDate(row["deleted_at"]);
  if (deletedAt === "invalid") {
    return { status: "rejected", reason: "invalid_deleted_at" };
  }

  if (existing.rows.length === 0) {
    await client.query(
      `INSERT INTO ${table}
         (user_id, ${extColumn}, created_at, updated_at, deleted_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, extId, createdAt ?? clientTs, clientTs, deletedAt ?? null],
    );
  } else {
    return applyIfNewer(
      client,
      `UPDATE ${table}
         SET updated_at = $1, deleted_at = $2
       WHERE user_id = $3 AND ${extColumn} = $4 AND updated_at < $1`,
      [clientTs, deletedAt ?? null, userId, extId],
    );
  }
  return { status: "applied" };
}

export async function applyFinykHiddenAccounts(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
): Promise<AppliedStatus> {
  return applyFinykTombstone(
    client,
    op,
    userId,
    clientTs,
    "finyk_hidden_accounts",
    "account_id",
  );
}

export async function applyFinykHiddenTransactions(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
): Promise<AppliedStatus> {
  return applyFinykTombstone(
    client,
    op,
    userId,
    clientTs,
    "finyk_hidden_transactions",
    "transaction_id",
  );
}

export async function applyFinykPerRowBlob(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
  table: string,
): Promise<AppliedStatus> {
  const row = op.row;
  const id = typeof row["id"] === "string" ? row["id"] : null;
  if (!id) return { status: "rejected", reason: "missing_id" };

  if (row["user_id"] == null) {
    return { status: "rejected", reason: "missing_user_id" };
  }
  if (row["user_id"] !== userId) {
    return { status: "rejected", reason: "user_id_mismatch" };
  }

  const existing = await client.query<{
    user_id: string;
    updated_at: Date;
    deleted_at: Date | null;
  }>(
    `SELECT user_id, updated_at, deleted_at FROM ${table} WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  if (existing.rows.length > 0) {
    if (existing!.rows[0]!.updated_at.getTime() >= clientTs.getTime()) {
      return { status: "rejected", reason: "lww_conflict" };
    }
  }

  if (op.op === "delete") {
    if (existing.rows.length === 0) {
      return { status: "rejected", reason: "not_found" };
    }
    return applyIfNewer(
      client,
      `UPDATE ${table}
         SET deleted_at = $1, updated_at = $1
       WHERE id = $2 AND user_id = $3 AND updated_at < $1`,
      [clientTs, id, userId],
    );
  }

  const dataJson = toJsonbParam(row["data_json"]);
  if (dataJson === null) {
    return { status: "rejected", reason: "missing_data_json" };
  }
  const createdAt = parseOptionalDate(row["created_at"]);
  if (createdAt === "invalid") {
    return { status: "rejected", reason: "invalid_created_at" };
  }
  const deletedAt = parseOptionalDate(row["deleted_at"]);
  if (deletedAt === "invalid") {
    return { status: "rejected", reason: "invalid_deleted_at" };
  }

  if (existing.rows.length === 0) {
    await client.query(
      `INSERT INTO ${table}
         (id, user_id, data_json, created_at, updated_at, deleted_at)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6)`,
      [
        id,
        userId,
        dataJson,
        createdAt ?? clientTs,
        clientTs,
        deletedAt ?? null,
      ],
    );
  } else {
    return applyIfNewer(
      client,
      `UPDATE ${table}
         SET data_json  = $1::jsonb,
             updated_at = $2,
             deleted_at = $3
       WHERE id = $4 AND user_id = $5 AND updated_at < $2`,
      [dataJson, clientTs, deletedAt ?? null, id, userId],
    );
  }
  return { status: "applied" };
}

/**
 * Причина відмови для повного рядка `finyk_prefs` без `prefs_delta`, коли на
 * сервері вже є злиті мітки. Нова вкладка бачить її і просить оновити сторінку.
 */
export const FINYK_PREFS_CLIENT_OUTDATED = "client_outdated";

export async function applyFinykPrefs(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
  ctx?: { originDeviceId: string | null },
): Promise<AppliedStatus> {
  if (op.op === "delete") {
    return { status: "rejected", reason: "delete_not_supported" };
  }

  const row = op.row;
  if (row["user_id"] == null) {
    return { status: "rejected", reason: "missing_user_id" };
  }
  if (row["user_id"] !== userId) {
    return { status: "rejected", reason: "user_id_mismatch" };
  }
  const originDeviceId = ctx?.originDeviceId ?? null;

  // P1 (аудит): оп із `prefs_delta` зливається по полях/елементах, а не
  // замінює рядок. Без дельти (старі клієнти, mobile) працює шлях нижче.
  const delta = parseFinykPrefsDelta(row[FINYK_PREFS_DELTA_FIELD]);
  if (delta) {
    return applyFinykPrefsDelta(
      client,
      op,
      userId,
      clientTs,
      delta,
      originDeviceId,
    );
  }

  const existing = await client.query<{
    updated_at: Date;
    prefs_json?: unknown;
  }>(`SELECT updated_at, prefs_json FROM finyk_prefs WHERE user_id = $1`, [
    userId,
  ]);
  if (existing.rows.length > 0) {
    if (existing!.rows[0]!.updated_at.getTime() >= clientTs.getTime()) {
      return { status: "rejected", reason: "lww_conflict" };
    }
  }

  // Мітки LWW веде лише сервер: клієнтський `_sync` не приймається ніколи
  // (зламаний клієнт із `floor` = 9e15 заблокував би всі дельти назавжди).
  //
  // Рішення власника 2026-11-29 («блокувати запис і просити оновити»): щойно
  // рядок має мітки (його вже писав клієнт із `prefs_delta`), повний знімок
  // без дельти (стара вкладка до оновлення) НЕ застосовується. Сервер не знає
  // бази старого клієнта, тож будь-яке злиття знімка або повертало б старий
  // стан, або мовчки губило б правки. Відмова термінальна для самого опа
  // (старий клієнт ставить `rejected` без повторів, див. запис журналу sync),
  // нічого не пишеться, решта батча не зачеплена. Користувачі без міток
  // (жоден новий клієнт ще не писав) ідуть старим шляхом нижче: інакше всі
  // не перезавантажені вкладки зламались би в момент деплою бекенду.
  const existingPrefs = existing.rows[0]?.prefs_json;
  if (hasMeta(existingPrefs)) {
    return { status: "rejected", reason: FINYK_PREFS_CLIENT_OUTDATED };
  }

  // Mobile-writer не шле `prefs_json` зовсім. Відсутній ключ лишає серверне
  // значення (як і pull на клієнті: upsert лише з присутніх колонок), інакше
  // пуш prefs із мобайла стирав би правила мерчантів і готівку в PG.
  let prefsJsonPatch = toJsonbParam(row["prefs_json"]);
  if (prefsJsonPatch !== null) {
    const parsed: unknown = JSON.parse(prefsJsonPatch);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      FINYK_PREFS_META_KEY in (parsed as Record<string, unknown>)
    ) {
      const { [FINYK_PREFS_META_KEY]: _omit, ...rest } = parsed as Record<
        string,
        unknown
      >;
      void _omit;
      prefsJsonPatch = JSON.stringify(rest);
      // У журнал теж не йде чужий `_sync`.
      row["prefs_json"] = prefsJsonPatch;
    }
  }
  const prefsJson = prefsJsonPatch ?? "{}";
  const monthlyPlanJson = toJsonbParam(row["monthly_plan_json"]) ?? "{}";
  const showBalance =
    row["show_balance"] === false || row["show_balance"] === 0 ? false : true;
  const excludedStatTxIds = readJsonbField(
    row,
    "excluded_stat_tx_ids",
    "excluded_stat_tx_ids_json",
    "[]",
  );
  const dismissedRecurring = readJsonbField(
    row,
    "dismissed_recurring",
    "dismissed_recurring_json",
    "[]",
  );

  if (existing.rows.length === 0) {
    await client.query(
      `INSERT INTO finyk_prefs
         (user_id, prefs_json, monthly_plan_json, show_balance,
          excluded_stat_tx_ids, dismissed_recurring,
          created_at, updated_at)
       VALUES ($1, $2::jsonb, $3::jsonb, $4, $5::jsonb, $6::jsonb, $7, $8)`,
      [
        userId,
        prefsJson,
        monthlyPlanJson,
        showBalance,
        excludedStatTxIds,
        dismissedRecurring,
        clientTs,
        clientTs,
      ],
    );
  } else {
    return applyIfNewer(
      client,
      `UPDATE finyk_prefs
         SET prefs_json           = COALESCE($1::jsonb, prefs_json),
             monthly_plan_json    = $2::jsonb,
             show_balance         = $3,
             excluded_stat_tx_ids = $4::jsonb,
             dismissed_recurring  = $5::jsonb,
             updated_at           = $6
       WHERE user_id = $7 AND updated_at < $6`,
      [
        prefsJsonPatch,
        monthlyPlanJson,
        showBalance,
        excludedStatTxIds,
        dismissedRecurring,
        clientTs,
        userId,
      ],
    );
  }
  return { status: "applied" };
}
