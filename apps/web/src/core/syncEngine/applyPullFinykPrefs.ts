/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Pull `finyk_prefs` (P1, злиття по полях).
 *
 * AI-CONTEXT: схема збіжності. Стан клієнта завжди = серверний злитий стан +
 * ще не відправлені локальні дельти. Сервер повертає КОЖЕН запис `finyk_prefs`
 * (і автору теж, див. `selectPullPage`), а в рядку, переписаному сервером зі
 * злиттям (маркер `prefs_merged`), лежить повний злитий знімок станом на цей
 * запис журналу. Тому на pull клієнт НЕ накладає чужу дельту, а бере знімок і
 * кладе поверх нього власні дельти з `sync_op_outbox` (у порядку черги). Записи
 * приходять у порядку журналу сервера, тож останній знімок = стан сервера;
 * годинники клієнтів у порівнянні не беруть участі.
 *
 * Рядок без маркера (старий сервер поклав сиру дельту/повний знімок клієнта)
 * -> `null`: далі генеричний LWW-upsert, як раніше.
 *
 * AI-DANGER: цей файл вантажиться ДИНАМІЧНО з `applyPullOp.ts` (лише для
 * `finyk_prefs`). Статичний імпорт повертає формат дельти в eager-бандл
 * (бюджет 262 kB). Імпортуй лише легкий `@sergeant/finyk-domain/domain/prefsDelta`.
 */
import type { SyncV2PullOp } from "@sergeant/api-client";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import {
  columnsFromRow,
  FINYK_PREFS_MERGED_FIELD,
  resolvePulledPrefs,
  type PendingPrefsOp,
} from "@sergeant/finyk-domain/domain/prefsDelta";

import type { ApplyPullOutcome } from "./applyPullOp.js";

/**
 * Ключі власних оп-ів, які сервер уже прийняв і повернув знімком. Знімок їх
 * вже містить, тож накладати їх з черги (поки ack ще не обробили) не можна:
 * інакше старіша дельта перекрила б новіший знімок. Лише памʼять процесу.
 */
const ACCEPTED_KEYS_MAX = 500;
const acceptedKeys = new Set<string>();

function rememberAccepted(key: string): void {
  acceptedKeys.add(key);
  if (acceptedKeys.size > ACCEPTED_KEYS_MAX) {
    const oldest = acceptedKeys.values().next().value;
    if (oldest !== undefined) acceptedKeys.delete(oldest);
  }
}

/** Test-only. */
export function __resetAcceptedPrefsKeysForTests(): void {
  acceptedKeys.clear();
}

/** Ще не відправлені оп-и `finyk_prefs` цього користувача, у порядку черги. */
export async function readPendingPrefsOps(
  client: SqliteMigrationClient,
  userId: string,
): Promise<PendingPrefsOp[]> {
  let rows: { idempotency_key: string; row: string }[];
  try {
    rows = await client.all<{ idempotency_key: string; row: string }>(
      `SELECT idempotency_key, row FROM sync_op_outbox
        WHERE user_id = ? AND table_name = 'finyk_prefs' AND status = 'pending'
        ORDER BY id ASC`,
      [userId],
    );
  } catch {
    // Таблиці черги ще немає (свіжа партиція): нічого не відправлено.
    return [];
  }
  const out: PendingPrefsOp[] = [];
  for (const r of rows) {
    try {
      const parsed: unknown = JSON.parse(r.row);
      if (parsed !== null && typeof parsed === "object")
        out.push({
          key: r.idempotency_key,
          row: parsed as Record<string, unknown>,
        });
    } catch {
      /* зіпсований рядок черги не накладається */
    }
  }
  return out;
}

export async function applyFinykPrefsDeltaPull(
  client: SqliteMigrationClient,
  op: SyncV2PullOp,
  userId: string,
): Promise<ApplyPullOutcome | null> {
  if (op.op === "delete") return null;
  const marker = op.row[FINYK_PREFS_MERGED_FIELD];
  if (typeof marker !== "string" || marker === "") return null;
  if (op.row["user_id"] !== userId) return "rejected";

  rememberAccepted(marker);
  const pending = await readPendingPrefsOps(client, userId);
  const next = resolvePulledPrefs(
    columnsFromRow(op.row),
    pending,
    acceptedKeys,
  );

  await client.run(
    `INSERT INTO finyk_prefs
       (user_id, monthly_plan_json, show_balance, excluded_stat_tx_ids_json,
        dismissed_recurring_json, prefs_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       monthly_plan_json = excluded.monthly_plan_json,
       show_balance = excluded.show_balance,
       excluded_stat_tx_ids_json = excluded.excluded_stat_tx_ids_json,
       dismissed_recurring_json = excluded.dismissed_recurring_json,
       prefs_json = excluded.prefs_json,
       updated_at = CASE
         WHEN julianday(finyk_prefs.updated_at) IS NULL
           OR julianday(finyk_prefs.updated_at) < julianday(excluded.updated_at)
         THEN excluded.updated_at
         ELSE finyk_prefs.updated_at
       END`,
    [
      userId,
      next.monthlyPlanJson,
      next.showBalance ? 1 : 0,
      JSON.stringify(next.excluded),
      JSON.stringify(next.dismissed),
      next.prefsJson,
      op.client_ts,
      op.client_ts,
    ],
  );
  return "applied";
}
