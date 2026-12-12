/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Перенос анонімного `finyk_prefs` в акаунт. Сервер із мітками злиття
 * відхиляє повний рядок без `prefs_delta` (`client_outdated`), тож рядок їде
 * з add-only дельтою (`legacyFullToDelta`) під окремим ключем ідемпотентності.
 */
import { enqueueOutboxUpsert } from "../syncEngine/enqueueOutboxUpsert.js";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import {
  columnsFromRow,
  FINYK_PREFS_DELTA_FIELD,
  legacyFullToDelta,
} from "@sergeant/finyk-domain/domain/prefsDelta";

export const FINYK_PREFS_TABLE = "finyk_prefs";
/** Окремий ключ ідемпотентності для оп-а з `prefs_delta`. */
export const FINYK_PREFS_DELTA_VARIANT = "prefs-delta-v1";

/**
 * Кладе рядок анонімного профілю в чергу акаунта й повертає його ключ.
 *
 * Для `finyk_prefs` рядок їде з add-only дельтою під окремим ключем: спроба
 * до цього фіксу лишила під старим ключем відхилений (`client_outdated`) або
 * не відправлений повний рядок, а той самий ключ повернув би його ж, а не
 * свіжий оп із дельтою. Тому ключ інший, а старий рядок прибирається (він би
 * лише висів у «Не прийнято»).
 */
export async function enqueueAnonymousRow(
  client: SqliteMigrationClient,
  args: {
    userId: string;
    table: string;
    isDelete: boolean;
    row: Record<string, unknown>;
    clientTs: string;
    keyOf: (variant?: string) => Promise<string>;
  },
): Promise<string> {
  const { userId, table, isDelete, row, clientTs, keyOf } = args;
  const withDelta = table === FINYK_PREFS_TABLE && !isDelete;
  if (withDelta)
    await client.run(
      `DELETE FROM sync_op_outbox
        WHERE idempotency_key = ?
          AND (status = 'pending' OR reject_reason = 'client_outdated')`,
      [await keyOf()],
    );
  const key = await keyOf(withDelta ? FINYK_PREFS_DELTA_VARIANT : undefined);
  await enqueueOutboxUpsert(client, {
    userId,
    table,
    op: isDelete ? "delete" : "insert",
    row: withDelta
      ? {
          ...row,
          [FINYK_PREFS_DELTA_FIELD]: legacyFullToDelta(columnsFromRow(row)),
        }
      : row,
    clientTs,
    idempotencyKey: key,
  });
  return key;
}
