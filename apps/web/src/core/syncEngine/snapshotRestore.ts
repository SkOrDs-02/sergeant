/**
 * Last validated: 2026-11-19
 * Status: Active
 *
 * Відновлення локальної копії зі знімка сервера, коли журнал змін уже
 * обрізаний (`410 sync_cursor_expired`, ADR-0105 §3). Спека:
 * `docs/work/specs/sync-snapshot-client-bootstrap.md`.
 *
 * Знімок (`GET /api/v2/sync/snapshot`) — поточні рядки модульних
 * sync-таблиць як pull-оп-и `insert` (tombstone-и включно, `origin = null`).
 * Їх застосовує той самий `applyPullOp` (LWW, строге `>`), а потім синк-таблиці
 * ЦЬОГО користувача ЗВОДЯТЬСЯ до стану сервера: локальні рядки, яких у знімку
 * немає, видаляються (рішення власника 2026-11-19 «привести до стану
 * сервера»). Без зведення видалення, зроблене на іншому пристрої понад вікно
 * журналу тому, сюди вже не доїхало б, і рядок жив би вічно.
 *
 * Запобіжники (кожен — з рішень спеки):
 *   - старт лише з порожньою чергою `pending`: знімок, знятий до доставки
 *     локальної правки, інакше перебив би її (`postponed`, наступний тік);
 *   - рядок із записом у `sync_op_outbox` БУДЬ-якого статусу при зведенні не
 *     видаляється: сервер його не має, а людина ще може відновити. Черга
 *     перевіряється повторно атомарно в DELETE, бо могла змінитися після відбору;
 *   - рядок з `updated_at` пізніше за старт відновлення теж: його записали
 *     й, можливо, вже спушили (черга порожня) поки качався знімок, а власні
 *     оп-и pull назад не повертає;
 *   - таблиця з рядком знімка або черги без придатного значення первинного
 *     ключа у зведенні не бере участі зовсім;
 *   - зведення — лише після повного проходу всіх сторінок; обрив посеред
 *     означає новий знімок із першої сторінки на наступному тіку.
 */
import type {
  SyncV2PullOp,
  SyncV2SnapshotOptions,
  SyncV2SnapshotResponse,
} from "@sergeant/api-client";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { SYNC_V2_PULL_MAX_LIMIT } from "@sergeant/shared";

import { applyPullOp, CLIENT_PULL_SUPPORTED_TABLES } from "./applyPullOp.js";
import {
  hasPendingOutbox,
  markReplicaBootstrapDone,
} from "./replicaBootstrap.js";
import { setSnapshotRestoring } from "./snapshotRestoreState.js";
import { writePullSinceCursor } from "./syncOpCursor.js";
import { markTxNotesBackfillDone } from "./txNotesBackfill.js";

/** Значення `localDeviceId` для `applyPullOp`: оп-и знімка мають `origin = null`. */
const SNAPSHOT_LOCAL_DEVICE = "snapshot-restore";

export interface SnapshotRestoreDeps {
  readonly client: SqliteMigrationClient;
  readonly userId: string;
  /** Одна сторінка знімка (з повтором на рейт-ліміт — справа викликача). */
  readonly fetchSnapshot: (
    opts: SyncV2SnapshotOptions,
  ) => Promise<SyncV2SnapshotResponse>;
  /** Отруйний рядок (порушення CHECK/FK) не має зупиняти відновлення. */
  readonly isConstraintFailure: (error: unknown) => boolean;
  readonly onRejected?: (op: SyncV2PullOp, error: unknown) => void;
  /** Сповіщає про запис одразу, навіть якщо потім знімок перерветься. */
  readonly onTableChanged?: (table: string) => void;
  readonly limit?: number;
  /** Знімок посеред разового повного проходу (див. `ApplyPullOptions`). */
  readonly healTombstoneTie?: boolean;
}

export type SnapshotRestoreResult =
  | { readonly status: "postponed" }
  | {
      readonly status: "restored";
      readonly asOfOpId: number;
      readonly applied: number;
      readonly rejected: number;
      readonly removed: number;
    };

/** Локальні колонки первинного ключа таблиці; `null` — таблиці немає. */
async function localPrimaryKey(
  client: SqliteMigrationClient,
  table: string,
): Promise<{ pk: string[]; hasUserId: boolean; hasUpdatedAt: boolean } | null> {
  try {
    const cols = await client.all<{ name: string; pk: number }>(
      `PRAGMA table_info(${table})`,
    );
    if (cols.length === 0) return null;
    const pk = cols
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name);
    return {
      pk,
      hasUserId: cols.some((c) => c.name === "user_id"),
      hasUpdatedAt: cols.some((c) => c.name === "updated_at"),
    };
  } catch {
    return null;
  }
}

/** Ключ рядка за локальним PK; `null` — відсутнє або непридатне значення. */
function rowKey(
  pk: readonly string[],
  row: Record<string, unknown>,
): string | null {
  const parts: string[] = [];
  for (const col of pk) {
    const value = row[col];
    if (typeof value !== "string" && typeof value !== "number") return null;
    parts.push(String(value));
  }
  return JSON.stringify(parts);
}

/** Захищає запис, якщо після відбору зʼявилась жива операція в черзі. */
function noLiveOutboxWrite(pk: readonly string[]): string {
  // Локальні PK — текст або цілі числа. Інші типи й пошкоджений JSON
  // захищають усю таблицю: за ними не можна надійно визначити рядок.
  const unusableKey = pk
    .map(
      () => "COALESCE(json_type(queued.row, ?), '') NOT IN ('text', 'integer')",
    )
    .join(" OR ");
  const matchingKey = pk
    .map(() => "CAST(json_extract(queued.row, ?) AS TEXT) = ?")
    .join(" AND ");
  return `NOT EXISTS (
    SELECT 1 FROM sync_op_outbox AS queued
    WHERE queued.user_id = ? AND queued.table_name = ?
      AND CASE WHEN json_valid(queued.row)
        THEN (${unusableKey}) OR (${matchingKey})
        ELSE 1
      END
  )`;
}

/**
 * Відновити копію зі знімка. `finally` скидає позначку «триває» і при помилці.
 */
export async function restoreFromSnapshot(
  deps: SnapshotRestoreDeps,
): Promise<SnapshotRestoreResult> {
  const { client, userId } = deps;
  if (await hasPendingOutbox(client, userId)) return { status: "postponed" };
  const startedAt = new Date().toISOString();

  setSnapshotRestoring(true);
  try {
    const tables = [...CLIENT_PULL_SUPPORTED_TABLES];
    const pkByTable = new Map<
      string,
      { pk: string[]; hasUserId: boolean; hasUpdatedAt: boolean } | null
    >();
    for (const table of tables) {
      pkByTable.set(table, await localPrimaryKey(client, table));
    }

    // Таблиці, які зводити НЕ можна: немає локальної таблиці, немає PK або
    // рядок знімка/черги без придатного значення ключа.
    const unsweepable = new Set<string>();
    for (const [table, info] of pkByTable) {
      if (!info || info.pk.length === 0) unsweepable.add(table);
    }
    const seen = new Set<string>();
    let applied = 0;
    let rejected = 0;

    const limit = deps.limit ?? SYNC_V2_PULL_MAX_LIMIT;
    let page = await deps.fetchSnapshot({ limit });
    const asOfOpId = page.as_of_op_id;
    for (;;) {
      for (const op of page.ops) {
        const info = pkByTable.get(op.table);
        if (info && info.pk.length > 0) {
          const key = rowKey(info.pk, op.row);
          if (key === null) unsweepable.add(op.table);
          else seen.add(`${op.table}\u0000${key}`);
        }
        try {
          const outcome = await applyPullOp(
            client,
            op,
            userId,
            SNAPSHOT_LOCAL_DEVICE,
            { healTombstoneTie: deps.healTombstoneTie === true },
          );
          if (outcome === "applied") {
            applied += 1;
            deps.onTableChanged?.(op.table);
          } else if (outcome === "rejected") {
            rejected += 1;
          }
        } catch (error) {
          if (!deps.isConstraintFailure(error)) throw error;
          rejected += 1;
          deps.onRejected?.(op, error);
        }
      }
      if (page.next_cursor === null) break;
      page = await deps.fetchSnapshot({
        cursor: page.next_cursor,
        asOfOpId,
        limit,
      });
    }

    // Захищене чергою: локальні правки, яких сервер не має (будь-який статус).
    const protectedKeys = new Set<string>();
    // Без прочитаної черги не знаємо, які рядки можна видаляти.
    const queued = await client.all<{ table_name: string; row: string }>(
      `SELECT table_name, row FROM sync_op_outbox WHERE user_id = ?`,
      [userId],
    );
    for (const entry of queued) {
      const info = pkByTable.get(entry.table_name);
      if (!info || info.pk.length === 0) continue;
      let row: Record<string, unknown> | null = null;
      try {
        row = JSON.parse(entry.row) as Record<string, unknown>;
      } catch {
        row = null;
      }
      const key = row ? rowKey(info.pk, row) : null;
      if (key === null) unsweepable.add(entry.table_name);
      else protectedKeys.add(`${entry.table_name}\u0000${key}`);
    }

    let removed = 0;
    for (const table of tables) {
      if (unsweepable.has(table)) continue;
      const info = pkByTable.get(table);
      if (!info) continue;
      const cols = info.pk.join(", ");
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (info.hasUserId) {
        conditions.push("user_id = ?");
        params.push(userId);
      }
      if (info.hasUpdatedAt) {
        // julianday читає і `datetime('now')`, і ISO з офсетом.
        conditions.push(
          "COALESCE(julianday(updated_at) > julianday(?), 0) = 0",
        );
        params.push(startedAt);
      }
      const scope = conditions.join(" AND ");
      const keys = info.pk.map((column) => ({ column, path: `$.${column}` }));
      const deleteWhere = [
        ...info.pk.map((column) => `${column} = ?`),
        ...conditions,
        noLiveOutboxWrite(info.pk),
      ].join(" AND ");
      const rows = await client.all<Record<string, unknown>>(
        `SELECT ${cols} FROM ${table}${scope ? ` WHERE ${scope}` : ""}`,
        params,
      );
      for (const row of rows) {
        const key = rowKey(info.pk, row);
        if (key === null) continue;
        const id = `${table}\u0000${key}`;
        if (seen.has(id) || protectedKeys.has(id)) continue;
        // Воркер перевіряє і мітку рядка, і чергу в тому самому DELETE.
        const deleted = await client.all(
          `DELETE FROM ${table} WHERE ${deleteWhere} RETURNING 1`,
          [
            ...info.pk.map((c) => row[c]),
            ...params,
            userId,
            table,
            ...keys.map(({ path }) => path),
            ...keys.flatMap(({ column, path }) => [path, String(row[column])]),
          ],
        );
        if (deleted.length > 0) {
          removed += deleted.length;
          deps.onTableChanged?.(table);
        }
      }
    }

    await writePullSinceCursor(client, userId, asOfOpId);
    await markReplicaBootstrapDone(client, userId);
    await markTxNotesBackfillDone(client, userId);

    return {
      status: "restored",
      asOfOpId,
      applied,
      rejected,
      removed,
    };
  } finally {
    setSnapshotRestoring(false);
  }
}
