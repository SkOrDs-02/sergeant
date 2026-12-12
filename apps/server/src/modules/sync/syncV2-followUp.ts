import type { PoolClient } from "pg";

import { logger } from "../../obs/logger.js";
import { encryptOpRowForStorage } from "../../lib/healthTextCrypto.js";
import type { AppliedFollowUp } from "./syncV2-types.js";
import type { SyncV2StreamOp } from "./syncV2Stream.js";

/** Префікс ключа ідемпотентності серверного оп-а (клієнтські ключі - UUID). */
export const FOLLOW_UP_KEY_PREFIX = "srv:";

/** Follow-up-и батча: один на PK (таблиця + ключ), ключ - останній оп-автор. */
interface PendingFollowUp {
  followUp: AppliedFollowUp;
  sourceKey: string;
}

/**
 * Канонічний ключ PK рядка за таблицею: вода - `date_key`, `nutrition_prefs` -
 * лише `user_id` (singleton). `null` - таблиця без follow-up-а або PK неповний.
 */
function pkKey(
  table: string,
  pk: { date_key?: unknown; user_id?: unknown },
): string | null {
  if (table === "nutrition_water_log") {
    if (typeof pk.date_key !== "string") return null;
    return `${table}\u0000${JSON.stringify({ date_key: pk.date_key })}`;
  }
  if (table === "nutrition_prefs") {
    if (typeof pk.user_id !== "string") return null;
    return `${table}\u0000${JSON.stringify({ user_id: pk.user_id })}`;
  }
  return null;
}

/** Ключ PK, який зачіпає оп (для таблиць із follow-up-ом), або `null`. */
function opPkKey(op: {
  table: string;
  row: Record<string, unknown>;
}): string | null {
  return pkKey(op.table, {
    date_key: op.row["date_key"],
    user_id: op.row["user_id"],
  });
}

function followUpKey(followUp: AppliedFollowUp): string {
  return (
    pkKey(followUp.table, {
      date_key: followUp.pk["date_key"],
      user_id: followUp.pk["user_id"],
    }) ?? `${followUp.table}\u0000${JSON.stringify(followUp.pk)}`
  );
}

/**
 * Збирає follow-up-и одного пуша (дельта води, злиття `nutrition_prefs`). Для кожного PK тримає найбільшу (обрізану)
 * мітку серед УСІХ прийнятих оп-ів цього PK у батчі (не лише дельт): до неї
 * `finalizeRow` підтягує серверний `updated_at`.
 */
export class FollowUpBatch {
  private readonly pending = new Map<string, PendingFollowUp>();
  private readonly maxTs = new Map<string, number>();

  /** Викликати для кожного прийнятого оп-а; `followUp` - з результату apply. */
  record(
    op: {
      table: string;
      row: Record<string, unknown>;
      idempotency_key: string;
    },
    clientTs: Date,
    followUp: AppliedFollowUp | undefined,
  ): void {
    const key = opPkKey(op);
    if (key !== null) {
      this.maxTs.set(
        key,
        Math.max(this.maxTs.get(key) ?? 0, clientTs.getTime()),
      );
    }
    if (followUp) {
      this.pending.set(followUpKey(followUp), {
        followUp,
        sourceKey: op.idempotency_key,
      });
    }
  }

  async finalize(
    client: PoolClient,
    userId: string,
  ): Promise<SyncV2StreamOp[]> {
    return finalizeFollowUps(client, userId, this.pending, this.maxTs);
  }
}

/**
 * Читає ФІНАЛЬНИЙ стан рядка (вода, `nutrition_prefs`) і піднімає серверний
 * `updated_at` до `max(мітки оп-ів цього PK у батчі) + 1 мс`; та сама мітка йде в
 * `client_ts` follow-up-а. `null` - рядка немає.
 *
 * Формула: `GREATEST(LEAST(maxTs + 1мс, now + 1мс), updated_at + 1мс)`. До
 * `finalizeRow` `updated_at` уже містить мітку кожного прийнятого оп-а цього PK
 * (apply пише `updated_at = clientTs` обрізаний, LWW монотонний), тому
 * `updated_at + 1 мс` гарантує: мітка follow-up-а строго більша за мітку кожного
 * прийнятого оп-а, а `updated_at` не зменшується. Стеля `now + 1 мс` діє лише
 * вище цієї межі: обрізані мітки пристрою, що поспішає, можуть бути `> now`
 * (`max(now, last + 1)`), і стеля не має їх обганяти.
 *
 * Чому так. Пристрої застосовують follow-up за клієнтським LWW (мітка оп-а проти
 * локального `updated_at`), а сервер приймає наступні `set` за своїм
 * `updated_at`. Однакова мітка робить обидва LWW однаковими. Мітка саме з
 * клієнтського годинника, а не `now`: явна правка користувача ПІСЛЯ дельти, що
 * приїхала наступною пачкою з міткою раніше за серверний `now` першого коміту,
 * інакше отримувала б `lww_conflict` і мовчки губилась.
 */
async function finalizeRow(
  client: PoolClient,
  userId: string,
  followUp: AppliedFollowUp,
  targetMs: number,
  now: Date,
): Promise<{ row: Record<string, unknown>; ts: Date } | null> {
  if (followUp.table === "nutrition_water_log") {
    const res = await client.query<{ volume_ml: number; updated_at: Date }>(
      `UPDATE nutrition_water_log
          SET updated_at = GREATEST(
                LEAST($3::timestamptz, $4::timestamptz),
                updated_at + interval '1 millisecond')
        WHERE user_id = $1 AND date_key = $2
        RETURNING volume_ml, updated_at`,
      // Стеля `now + 1 мс` лише обмежує ціль `maxTs + 1`; нижню межу задає
      // `updated_at + 1 мс` (див. коментар до `finalizeRow`): стеля НІКОЛИ не
      // опускає мітку нижче прийнятого оп-а. Клієнт, що поспішає, дає обрізані
      // мітки `> now` (`createClientTsClamp`: `max(now, last + 1)`), і
      // `LEAST(..)` без цієї нижньої межі відкотило б `updated_at` назад.
      [
        userId,
        followUp.pk["date_key"],
        new Date(targetMs),
        new Date(now.getTime() + 1),
      ],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      row: {
        user_id: userId,
        date_key: followUp.pk["date_key"],
        // Hard Rule #1: числові поля з БД - у number.
        volume_ml: Number(r.volume_ml),
      },
      ts: r.updated_at,
    };
  }
  if (followUp.table === "nutrition_prefs") {
    // Та сама мітка, що й для води: серверний `updated_at` = клієнтська мітка
    // follow-up-а, інакше автор патча (чий власний оп pull відсікає за origin)
    // пропустив би злитий стан як застарілий або сервер відхилив би його
    // наступний патч.
    const res = await client.query<{
      prefs_json: unknown;
      active_pantry_id: string | null;
      updated_at: Date;
    }>(
      `UPDATE nutrition_prefs
          SET updated_at = GREATEST(
                LEAST($2::timestamptz, $3::timestamptz),
                updated_at + interval '1 millisecond'),
              -- Карта міток ключів (міграція 181) НЕ піднімається: підняття
              -- зняло б захист від старіших патчів. Лише зберігаємо
              -- узгодженість: була дійсна (at = updated_at) - тягнемо за
              -- новим updated_at, ні - лишаємо (буде матеріалізована).
              prefs_key_ts_at = CASE
                WHEN prefs_key_ts_at = updated_at THEN GREATEST(
                  LEAST($2::timestamptz, $3::timestamptz),
                  updated_at + interval '1 millisecond')
                ELSE prefs_key_ts_at END
        WHERE user_id = $1
        RETURNING prefs_json, active_pantry_id, updated_at`,
      [userId, new Date(targetMs), new Date(now.getTime() + 1)],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      row: {
        user_id: userId,
        // Повний знімок рядком, як `rewriteRowAsFullSnapshot` у `applyPrefs`.
        prefs_json: JSON.stringify(r.prefs_json),
        active_pantry_id: r.active_pantry_id,
      },
      ts: r.updated_at,
    };
  }
  return null;
}

/**
 * Наприкінці батча дописує в `sync_op_log` по ОДНОМУ серверному оп-у на PK з
 * фінального стану рядка (`op='insert'`, `origin_device_id = NULL`, `client_ts` = підняті
 * `updated_at` рядка). NULL-origin бачить КОЖЕН пристрій, зокрема автор, чий власний оп pull
 * відфільтровує; мітка follow-up-а не нижча за будь-яку прийняту клієнтську.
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
  maxTs: ReadonlyMap<string, number>,
): Promise<SyncV2StreamOp[]> {
  const out: SyncV2StreamOp[] = [];
  if (pending.size === 0) return out;
  const now = new Date();
  for (const { followUp, sourceKey } of pending.values()) {
    await client.query("SAVEPOINT op_follow_up");
    try {
      const target = (maxTs.get(followUpKey(followUp)) ?? now.getTime()) + 1;
      const final = await finalizeRow(client, userId, followUp, target, now);
      if (!final) {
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
          JSON.stringify(encryptOpRowForStorage(followUp.table, final.row)),
          final.ts,
        ],
      );
      await client.query("RELEASE SAVEPOINT op_follow_up");
      const inserted = res.rows[0];
      if (!inserted) continue;
      out.push({
        id: Number(inserted.id),
        table: followUp.table,
        op: "insert",
        row: final.row,
        client_ts: final.ts.toISOString(),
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
