import type { PoolClient } from "pg";

import { logger } from "../../obs/logger.js";
import { encryptOpRowForStorage } from "../../lib/healthTextCrypto.js";
import type { AppliedFollowUp } from "./syncV2-types.js";
import type { SyncV2StreamOp } from "./syncV2Stream.js";

/** Префікс ключа ідемпотентності серверного оп-а (клієнтські ключі - UUID). */
export const FOLLOW_UP_KEY_PREFIX = "srv:";

/**
 * Дописує в `sync_op_log` серверний оп-наслідок прийнятого оп-а клієнта
 * (`AppliedStatus.followUp`): `op='insert'`, `origin_device_id = NULL` (його
 * бачить КОЖЕН пристрій, зокрема автор), `client_ts = now`.
 *
 * Навіщо `now`, а не мітка автора: автор уже записав у себе локальний рядок із
 * власною міткою, і оп із тією самою міткою його generic pull-apply відсіяв би
 * як «не новіший за локальний». Серверна мітка новіша за будь-яку обрізану
 * клієнтську (`clampClientTs` не пропускає майбутнє), тож підсумок застосується.
 *
 * Ключ `srv:<ключ-автора>` робить повтор безпечним: повтор оп-а автора не доходить
 * до apply (дедуп у `syncV2Push`), а `ON CONFLICT DO NOTHING` страхує гонку.
 *
 * Помилка запису НЕ валить транзакцію пуша: запис іде під власним savepoint-ом,
 * а на збої повертається `null`. Це лише прискорювач збіжності: без нього автор
 * побачить підсумок при наступному своєму записі, дані не губляться.
 */
export async function insertFollowUpOp(
  client: PoolClient,
  userId: string,
  sourceKey: string,
  followUp: AppliedFollowUp,
): Promise<SyncV2StreamOp | null> {
  await client.query("SAVEPOINT op_follow_up");
  try {
    const now = new Date();
    const res = await client.query<{ id: string; server_ts: Date }>(
      `INSERT INTO sync_op_log
         (user_id, idempotency_key, table_name, op, row, client_ts,
          origin_device_id, status, reject_reason)
       VALUES ($1, $2, $3, 'insert', $4, $5, NULL, 'applied', NULL)
       ON CONFLICT (user_id, idempotency_key) DO NOTHING
       RETURNING id, server_ts`,
      [
        userId,
        `${FOLLOW_UP_KEY_PREFIX}${sourceKey}`,
        followUp.table,
        JSON.stringify(encryptOpRowForStorage(followUp.table, followUp.row)),
        now,
      ],
    );
    await client.query("RELEASE SAVEPOINT op_follow_up");
    const inserted = res.rows[0];
    if (!inserted) return null;
    return {
      id: Number(inserted.id),
      table: followUp.table,
      op: "insert",
      row: followUp.row,
      client_ts: now.toISOString(),
      server_ts: inserted.server_ts.toISOString(),
      origin_device_id: null,
    };
  } catch (err: unknown) {
    try {
      await client.query("ROLLBACK TO SAVEPOINT op_follow_up");
      await client.query("RELEASE SAVEPOINT op_follow_up");
    } catch {
      /* primary rollback у викликача підхопить отруєну транзакцію */
    }
    logger.warn({
      msg: "sync_v2_follow_up_failed",
      table: followUp.table,
      err: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
