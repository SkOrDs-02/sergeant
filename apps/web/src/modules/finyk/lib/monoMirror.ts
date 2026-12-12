/**
 * SQLite-backed mirror for the three Mono caches that previously
 * lived only in localStorage:
 *
 *   - `finyk_tx_cache`           → `finyk_mono_transactions` (per-row, LWW
 *                                   on `mono_time`).
 *   - `finyk_info_cache`         → `finyk_mono_accounts` (per-account upsert)
 *                                   plus a snapshot row in
 *                                   `finyk_mono_account_snapshots` for
 *                                   balance history.
 *   - `finyk_tx_cache_last_good` → coexists with the primary mirror; we
 *                                   keep last-good as a JSON LS shim
 *                                   (it's a fallback snapshot, not a
 *                                   per-row source-of-truth).
 *
 * Stage 4 PR #038 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`.
 *
 * Mono is the external source-of-truth — write-ordering follows the
 * API's own `time` field (Unix seconds) rather than our local clock,
 * so re-runs of the same fetch are idempotent and out-of-order
 * deliveries (e.g. webhook reorderings, race with manual refetch) do
 * not silently overwrite newer rows.
 */

import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

interface MonoAccountInput {
  id: string;
  balance?: number | null | undefined;
  creditLimit?: number | null | undefined;
  [k: string]: unknown;
}

/** Скільки днів тримаємо знімки балансу рахунків. */
export const SNAPSHOT_RETENTION_DAYS = 90;

/** Рядків на один INSERT: 100 × ≤6 параметрів — далеко під ліміт змінних SQLite. */
const ROWS_PER_STATEMENT = 100;

function* chunked<T>(
  items: ReadonlyArray<T>,
  size = ROWS_PER_STATEMENT,
): Generator<T[]> {
  for (let i = 0; i < items.length; i += size) {
    yield items.slice(i, i + size);
  }
}

/**
 * Upsert a batch of Mono transactions for a single user.
 *
 * Writes are LWW on Mono's own `time` field — only newer rows
 * overwrite existing ones. Rows where `mono_time` regresses are
 * silently kept (the existing row wins). Empty batches are no-ops.
 *
 * @returns the number of rows the caller attempted to upsert (after
 *   filtering out rows missing an `id`).
 */
export async function writeMonoTransactions(
  client: SqliteMigrationClient,
  userId: string,
  txs: ReadonlyArray<Transaction>,
): Promise<number> {
  if (txs.length === 0 || !userId) return 0;

  const rows: unknown[][] = [];
  for (const tx of txs) {
    const txId = tx.id;
    if (!txId) continue;
    rows.push([
      userId,
      txId,
      tx.accountId ?? "",
      typeof tx.time === "number" ? tx.time : 0,
      JSON.stringify(tx),
    ]);
  }
  for (const chunk of chunked(rows)) {
    // Один багаторядковий INSERT на пачку: атомарний сам по собі й без
    // `BEGIN` (спільний хендл ділять мігратори й anonymous-перенос, а
    // вкладений BEGIN у sqlite падає).
    await client.run(
      `INSERT INTO finyk_mono_transactions
         (user_id, tx_id, account_id, mono_time, data_json, imported_at)
       VALUES ${chunk.map(() => "(?, ?, ?, ?, ?, datetime('now'))").join(", ")}
       ON CONFLICT(user_id, tx_id) DO UPDATE SET
         account_id = excluded.account_id,
         mono_time = excluded.mono_time,
         data_json = excluded.data_json,
         imported_at = datetime('now')
       WHERE excluded.mono_time >= finyk_mono_transactions.mono_time`,
      chunk.flat(),
    );
  }
  return rows.length;
}

/**
 * Прибирає з дзеркала операції рахунків, яких Фінік не враховує (валютні:
 * UAH-only без FX). Сервер їх більше не віддає, але раніше записані рядки
 * лишались би в дзеркалі назавжди і далі складали центи з копійками.
 */
export async function deleteMonoTransactionsOfAccounts(
  client: SqliteMigrationClient,
  userId: string,
  accountIds: ReadonlyArray<string>,
): Promise<void> {
  if (accountIds.length === 0 || !userId) return;
  await client.run(
    `DELETE FROM finyk_mono_transactions
      WHERE user_id = ?
        AND account_id IN (${accountIds.map(() => "?").join(", ")})`,
    [userId, ...accountIds],
  );
}

/**
 * Видаляє з дзеркала операції за id (надгробки сервера: скасований холд).
 * Оверлеї (категорія, нотатка, теги) живуть в інших таблицях і не чіпаються.
 * Ідемпотентне.
 *
 * @returns кількість id, які передано на видалення.
 */
export async function deleteMonoTransactionsByIds(
  client: SqliteMigrationClient,
  userId: string,
  txIds: ReadonlyArray<string>,
): Promise<number> {
  const ids = [...new Set(txIds.filter(Boolean))];
  if (ids.length === 0 || !userId) return 0;
  for (const chunk of chunked(ids, 400)) {
    await client.run(
      `DELETE FROM finyk_mono_transactions
        WHERE user_id = ?
          AND tx_id IN (${chunk.map(() => "?").join(", ")})`,
      [userId, ...chunk],
    );
  }
  return ids.length;
}

/**
 * Повне очищення дзеркала банку цього користувача: операції, рахунки і знімки
 * балансів. Викликається, коли банківську історію видалено (явна дія людини
 * на цьому пристрої або `hasStoredHistory === false` від сервера після
 * видалення з іншого пристрою). Ручні записи, категорії й бюджети живуть в
 * інших таблицях і не зачіпаються. Ідемпотентне.
 */
export async function clearMonoMirror(
  client: SqliteMigrationClient,
  userId: string,
): Promise<void> {
  if (!userId) return;
  for (const table of [
    "finyk_mono_transactions",
    "finyk_mono_accounts",
    "finyk_mono_account_snapshots",
  ]) {
    await client.run(`DELETE FROM ${table} WHERE user_id = ?`, [userId]);
  }
}

/**
 * Upsert the user's Mono account list. Each account is keyed by
 * `(user_id, account_id)` and `data_json` carries the full DTO so
 * surfaces that need cashback type / IBAN / sendId can read them
 * back without a second fetch.
 *
 * @returns number of accounts the caller attempted to upsert.
 */
export async function writeMonoAccounts(
  client: SqliteMigrationClient,
  userId: string,
  accounts: ReadonlyArray<MonoAccountInput>,
): Promise<number> {
  if (accounts.length === 0 || !userId) return 0;

  const rows: unknown[][] = [];
  for (const acc of accounts) {
    if (!acc.id) continue;
    rows.push([userId, acc.id, JSON.stringify(acc)]);
  }
  for (const chunk of chunked(rows)) {
    await client.run(
      `INSERT INTO finyk_mono_accounts
         (user_id, account_id, data_json, imported_at)
       VALUES ${chunk.map(() => "(?, ?, ?, datetime('now'))").join(", ")}
       ON CONFLICT(user_id, account_id) DO UPDATE SET
         data_json = excluded.data_json,
         imported_at = datetime('now')`,
      chunk.flat(),
    );
  }
  return rows.length;
}

/**
 * Append a balance snapshot for each account at the given timestamp.
 *
 * Snapshots are immutable per `(user_id, account_id, snapshot_at)` —
 * ON CONFLICT DO NOTHING so re-fetching the same instant does not
 * grow the table. Ретеншн: один знімок на рахунок на добу (найновіший),
 * старші за 90 днів видаляються. `balance` and `credit_limit` are denormalised
 * into typed columns so growth dashboards can SUM/AVG without
 * parsing `data_json`.
 *
 * @param snapshotAt - ISO-8601 timestamp; pass the same value for
 *   every account in a batch to record a coherent snapshot.
 * @returns number of snapshot rows the caller attempted to append.
 */
export async function writeMonoAccountSnapshots(
  client: SqliteMigrationClient,
  userId: string,
  accounts: ReadonlyArray<MonoAccountInput>,
  snapshotAt: string,
): Promise<number> {
  if (accounts.length === 0 || !userId || !snapshotAt) return 0;

  const rows: unknown[][] = [];
  for (const acc of accounts) {
    if (!acc.id) continue;
    rows.push([
      userId,
      acc.id,
      snapshotAt,
      typeof acc.balance === "number" ? acc.balance : 0,
      typeof acc.creditLimit === "number" ? acc.creditLimit : null,
      JSON.stringify(acc),
    ]);
  }
  for (const chunk of chunked(rows)) {
    await client.run(
      `INSERT INTO finyk_mono_account_snapshots
         (user_id, account_id, snapshot_at, balance, credit_limit, data_json)
       VALUES ${chunk.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}
       ON CONFLICT(user_id, account_id, snapshot_at) DO NOTHING`,
      chunk.flat(),
    );
  }

  // Ретеншн (той самий запис): читача таблиці немає, тож без обрізання вона
  // росла б вічно в OPFS. Не більше одного знімка на рахунок на добу
  // (лишається найновіший) і нічого старішого за SNAPSHOT_RETENTION_DAYS.
  // Доба тут — UTC-префікс ISO-інстанта (це не межа особистої доби).
  const day = snapshotAt.slice(0, 10);
  const ids = rows.map((r) => r[1]);
  for (const chunk of chunked(
    ids.map((id) => [id]),
    400,
  )) {
    await client.run(
      `DELETE FROM finyk_mono_account_snapshots
        WHERE user_id = ?
          AND account_id IN (${chunk.map(() => "?").join(", ")})
          AND substr(snapshot_at, 1, 10) = ?
          AND snapshot_at <> ?`,
      [userId, ...chunk.flat(), day, snapshotAt],
    );
  }
  const at = Date.parse(snapshotAt);
  if (Number.isFinite(at)) {
    const cutoff = new Date(
      at - SNAPSHOT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();
    // Лише рахунки поточної пачки й ніколи не останній знімок рахунку:
    // рахунок, що перестав оновлюватись, лишає по собі хоч один знімок.
    for (const chunk of chunked(
      ids.map((id) => [id]),
      400,
    )) {
      await client.run(
        `DELETE FROM finyk_mono_account_snapshots
          WHERE user_id = ?
            AND account_id IN (${chunk.map(() => "?").join(", ")})
            AND snapshot_at < ?
            AND EXISTS (
              SELECT 1 FROM finyk_mono_account_snapshots newer
               WHERE newer.user_id = finyk_mono_account_snapshots.user_id
                 AND newer.account_id = finyk_mono_account_snapshots.account_id
                 AND newer.snapshot_at > finyk_mono_account_snapshots.snapshot_at
            )`,
        [userId, ...chunk.flat(), cutoff],
      );
    }
  }
  return rows.length;
}
