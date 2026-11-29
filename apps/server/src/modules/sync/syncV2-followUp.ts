import type { PoolClient } from "pg";

import { logger } from "../../obs/logger.js";
import { encryptOpRowForStorage } from "../../lib/healthTextCrypto.js";
import type { AppliedFollowUp } from "./syncV2-types.js";
import type { SyncV2StreamOp } from "./syncV2Stream.js";

/** Префікс ключа ідемпотентності серверного оп-а (клієнтські ключі - UUID). */
export const FOLLOW_UP_KEY_PREFIX = "srv:";

/** Follow-up-и батча: один на PK (таблиця + ключ), ключ - останній оп-автор. */
export interface PendingFollowUp {
  followUp: AppliedFollowUp;
  sourceKey: string;
}

export function followUpMapKey(followUp: AppliedFollowUp): string {
  return `${followUp.table}\u0000${JSON.stringify(followUp.pk)}`;
}

/**
 * Читає ФІНАЛЬНИЙ стан рядка і піднімає серверний `updated_at` до `now` (та сама
 * мітка піде в `client_ts` follow-up-а). `null` - рядка вже немає.
 *
 * Чому піднімати. Пристрої застосовують follow-up за клієнтським LWW (мітка
 * оп-а проти локального `updated_at`), а сервер приймає наступні `set` за своїм
 * `updated_at`. Якби серверний лишався міткою автора (< now), `set` із міткою
 * між ними сервер прийняв би, а пристрої лишились би з follow-up-ом, що його
 * «перебив» би хибно. Однакова мітка робить обидва LWW однаковими.
 */
async function finalizeRow(
  client: PoolClient,
  userId: string,
  followUp: AppliedFollowUp,
  now: Date,
): Promise<Record<string, unknown> | null> {
  if (followUp.table === "nutrition_water_log") {
    const res = await client.query<{ volume_ml: number }>(
      `UPDATE nutrition_water_log
          SET updated_at = GREATEST(updated_at, $3)
        WHERE user_id = $1 AND date_key = $2
        RETURNING volume_ml`,
      [userId, followUp.pk["date_key"], now],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      user_id: userId,
      date_key: followUp.pk["date_key"],
      // Hard Rule #1: числові поля з БД - у number.
      volume_ml: Number(r.volume_ml),
    };
  }
  return null;
}

/**
 * Наприкінці батча дописує в `sync_op_log` по ОДНОМУ серверному оп-у на PK з
 * фінального стану рядка (`op='insert'`, `origin_device_id = NULL`, `client_ts =
 * now`). NULL-origin бачить КОЖЕН пристрій, зокрема автор, чий власний оп pull
 * відфільтровує; мітка `now` новіша за будь-яку обрізану клієнтську.
 *
 * Ключ `srv:<ключ-автора>` + `ON CONFLICT DO NOTHING` страхують гонку. Повтор
 * оп-а автора до apply не доходить (дедуп у `syncV2Push`).
 *
 * Збій запису не валить транзакцію пуша (власний savepoint) - це лише
 * прискорювач збіжності: без нього автор побачить підсумок при наступному записі.
 */
export async function finalizeFollowUps(
  client: PoolClient,
  userId: string,
  pending: ReadonlyMap<string, PendingFollowUp>,
): Promise<SyncV2StreamOp[]> {
  const out: SyncV2StreamOp[] = [];
  if (pending.size === 0) return out;
  const now = new Date();
  for (const { followUp, sourceKey } of pending.values()) {
    await client.query("SAVEPOINT op_follow_up");
    try {
      const row = await finalizeRow(client, userId, followUp, now);
      if (!row) {
        await client.query("RELEASE SAVEPOINT op_follow_up");
        continue;
      }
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
          JSON.stringify(encryptOpRowForStorage(followUp.table, row)),
          now,
        ],
      );
      await client.query("RELEASE SAVEPOINT op_follow_up");
      const inserted = res.rows[0];
      if (!inserted) continue;
      out.push({
        id: Number(inserted.id),
        table: followUp.table,
        op: "insert",
        row,
        client_ts: now.toISOString(),
        server_ts: inserted.server_ts.toISOString(),
        origin_device_id: null,
      });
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
    }
  }
  return out;
}
