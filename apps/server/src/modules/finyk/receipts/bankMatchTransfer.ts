/**
 * Status: Active
 *
 * Перенесення правок людини з витрати, створеної чеком, на операцію банку й
 * повернення їх назад. Працює в транзакції викликача, після `lockUserSyncOpLog`:
 * поруч із кожним записом пише оп синхронізації, інакше інші пристрої про нього
 * не дізнаються.
 */
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { emitServerSyncOps } from "../../sync/serverOpLog.js";
import {
  applyFinykPerTxJsonbArray,
  applyFinykTxCategories,
} from "../../sync/finyk/applyTxMappings.js";
import { applyFinykTxNotes } from "../../sync/finyk/applyTxNotes.js";
import { NOTE_MAX_LEN } from "../../sync/syncV2-core.js";
import type { SyncV2Op } from "../../../http/schemas.js";

export interface TxExtras {
  category: string | null;
  note: string | null;
  tags: string[];
}

export interface TransferState {
  before: TxExtras;
  after: TxExtras;
}

/** Правки ручного запису лежать під обома формами ключа. */
export function expenseKeys(expenseId: string): string[] {
  return [`manual_${expenseId}`, expenseId];
}

/** Перша форма ключа, під якою щось є, виграє. */
export async function readExtras(
  client: PoolClient,
  userId: string,
  keys: readonly string[],
): Promise<TxExtras> {
  const { rows } = await client.query<{
    category: string | null;
    note: string | null;
    tags: unknown;
  }>(
    `SELECT
       (SELECT category_id FROM finyk_tx_categories
         WHERE user_id = $1 AND transaction_id = ANY($2::text[])
           AND deleted_at IS NULL
         ORDER BY array_position($2::text[], transaction_id) LIMIT 1) AS category,
       (SELECT note FROM finyk_tx_notes
         WHERE user_id = $1 AND transaction_id = ANY($2::text[])
           AND deleted_at IS NULL
         ORDER BY array_position($2::text[], transaction_id) LIMIT 1) AS note,
       (SELECT tags_json FROM finyk_tx_tags
         WHERE user_id = $1 AND transaction_id = ANY($2::text[])
           AND deleted_at IS NULL
         ORDER BY array_position($2::text[], transaction_id) LIMIT 1) AS tags`,
    [userId, keys],
  );
  const row = rows[0];
  return {
    category: row?.category ?? null,
    note: row?.note ?? null,
    tags: Array.isArray(row?.tags)
      ? row.tags.filter((t): t is string => typeof t === "string")
      : [],
  };
}

/** Поділ чи борг на витраті: такі пари не об'єднуємо, щоб не загубити зв'язок. */
export async function hasSplitOrDebt(
  client: PoolClient,
  userId: string,
  expenseId: string,
): Promise<boolean> {
  const { rows } = await client.query<{ blocked: boolean }>(
    `SELECT (
       EXISTS (SELECT 1 FROM finyk_tx_splits
                WHERE user_id = $1 AND transaction_id = ANY($2::text[])
                  AND deleted_at IS NULL AND splits_json <> '[]'::jsonb)
       OR EXISTS (SELECT 1 FROM finyk_debts
                   WHERE user_id = $1 AND deleted_at IS NULL
                     AND (data_json -> 'linkedTxIds' ?| $2::text[]
                          OR data_json -> 'txLinks' ?| $2::text[]))
       OR EXISTS (SELECT 1 FROM finyk_receivables
                   WHERE user_id = $1 AND deleted_at IS NULL
                     AND (data_json -> 'linkedTxIds' ?| $2::text[]
                          OR data_json -> 'txLinks' ?| $2::text[]))
     ) AS blocked`,
    [userId, expenseKeys(expenseId)],
  );
  return rows[0]?.blocked === true;
}

/** Рядки нотаток без повторів: повторне об'єднання нічого не дописує. */
export function mergeNote(
  ...parts: ReadonlyArray<string | null>
): string | null {
  const lines: string[] = [];
  for (const part of parts) {
    for (const raw of (part ?? "").split("\n")) {
      const line = raw.trim();
      if (line && !lines.includes(line)) lines.push(line);
    }
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

/** Нотатка, що не вміститься, зупиняє об'єднання: обрізати означало б загубити. */
export function noteFits(note: string | null): boolean {
  return (note?.length ?? 0) <= NOTE_MAX_LEN;
}

type Field = keyof TxExtras;

const TABLES: Record<Field, string> = {
  category: "finyk_tx_categories",
  note: "finyk_tx_notes",
  tags: "finyk_tx_tags",
};

function sameField(a: TxExtras, b: TxExtras, field: Field): boolean {
  return JSON.stringify(a[field]) === JSON.stringify(b[field]);
}

/** Пише лише поля, які відрізняються, і поруч кладе опи для пристроїв. */
export async function writeExtras(
  client: PoolClient,
  userId: string,
  txId: string,
  current: TxExtras,
  next: TxExtras,
): Promise<void> {
  for (const field of ["category", "note", "tags"] as const) {
    if (sameField(current, next, field)) continue;
    const table = TABLES[field];
    const at = await nextTimestamp(client, userId, txId, field);
    const value = next[field];
    const empty = value === null || value.length === 0;
    const iso = at.toISOString();
    const row: Record<string, unknown> = {
      user_id: userId,
      transaction_id: txId,
      created_at: iso,
      updated_at: iso,
      deleted_at: empty ? iso : null,
      ...(field === "category" && !empty ? { category_id: value } : {}),
      ...(field === "note" ? { note: value ?? "" } : {}),
      ...(field === "tags" ? { tags_json: value } : {}),
    };
    const key = createHash("sha256")
      .update(`${userId}|${table}|${txId}|${iso}`)
      .digest("hex")
      .slice(0, 32);
    const op: SyncV2Op = {
      table,
      op: empty ? "delete" : "insert",
      row,
      client_ts: iso,
      idempotency_key: `srv-rbm-${key}`,
    };
    const result =
      field === "category"
        ? await applyFinykTxCategories(client, op, userId, at)
        : field === "note"
          ? await applyFinykTxNotes(client, op, userId, at)
          : await applyFinykPerTxJsonbArray(
              client,
              op,
              userId,
              at,
              "finyk_tx_tags",
              "tags_json",
            );
    if (result.status !== "applied") {
      throw new Error(`receipt bank match: ${table} not applied`);
    }
    await emitServerSyncOps(client, userId, table, [
      {
        idempotencyKey: op.idempotency_key,
        op: empty ? "delete" : "insert",
        row,
        clientTs: at,
      },
    ]);
  }
}

/** Мітка, новіша за наявний рядок: годинник пристрою міг випередити сервер. */
async function nextTimestamp(
  client: PoolClient,
  userId: string,
  txId: string,
  field: Field,
): Promise<Date> {
  const sql = {
    category: `SELECT updated_at FROM finyk_tx_categories WHERE user_id = $1 AND transaction_id = $2 FOR UPDATE`,
    note: `SELECT updated_at FROM finyk_tx_notes WHERE user_id = $1 AND transaction_id = $2 FOR UPDATE`,
    tags: `SELECT updated_at FROM finyk_tx_tags WHERE user_id = $1 AND transaction_id = $2 FOR UPDATE`,
  }[field];
  const { rows } = await client.query<{ updated_at: Date }>(sql, [
    userId,
    txId,
  ]);
  return new Date(
    Math.max(Date.now(), (rows[0]?.updated_at.getTime() ?? 0) + 1),
  );
}
