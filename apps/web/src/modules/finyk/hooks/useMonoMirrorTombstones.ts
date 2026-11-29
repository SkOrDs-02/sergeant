/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Надгробки сервера (`deletedIds` у GET /api/mono/transactions: скасований
 * холд) прибирають операцію з локального дзеркала. Без цього upsert-only
 * дзеркало тримало б скасований холд витратою на пристрої назавжди. Після
 * видалення кеш у памʼяті перечитується (підказка `deletedTransactionIds`
 * не дає пропустити перечитування), а споживачі дзеркала отримують сповіщення,
 * тож зникнення видно без перезавантаження.
 */
import { useCallback } from "react";
import { getSqliteDb } from "../../../core/db/sqlite";
import { logger } from "@shared/lib";
import { migrateFinyk } from "../lib/clientMigrate";
import { deleteMonoTransactionsByIds } from "../lib/monoMirror";
import {
  getCachedFinykMonoMirrorState,
  refreshFinykMonoMirrorState,
  type MonoMirrorRefreshHint,
} from "../lib/monoMirrorReader";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { notifyFinykMonoMirrorRefresh } from "../lib/monoMirrorGate";
import {
  fetchAllMonoTransactionsWithMeta,
  type MonoTransactionsPage,
  type MonoTransactionsRange,
} from "./monoTransactionsLoader";

/**
 * Перечитує дзеркало лише коли щойно записаний пакет його змінив; повертає
 * `true`, якщо кеш справді оновлено (тоді варто сповістити споживачів).
 */
export async function refreshMirrorIfChanged(
  client: SqliteMigrationClient,
  userId: string,
  hint: MonoMirrorRefreshHint,
): Promise<boolean> {
  const before = getCachedFinykMonoMirrorState();
  const after = await refreshFinykMonoMirrorState(client, userId, hint);
  return after !== before;
}

export function useApplyMonoTombstones(userId: string | null) {
  return useCallback(
    async (ids: readonly string[]) => {
      if (!userId || ids.length === 0) return;
      try {
        const handle = await getSqliteDb();
        const client = handle.migrationClient();
        await migrateFinyk(client);
        await deleteMonoTransactionsByIds(client, userId, ids);
        const refreshed = await refreshMirrorIfChanged(client, userId, {
          deletedTransactionIds: ids,
        });
        if (refreshed) notifyFinykMonoMirrorRefresh();
      } catch (err) {
        logger.warn(
          "[finyk.monoMirror] delete cancelled transactions failed",
          err instanceof Error ? err.message : err,
        );
      }
    },
    [userId],
  );
}

/**
 * Завантажувач сторінок, що одразу застосовує надгробки до дзеркала. Дані
 * (`transactions`) віддаються як є: зниклий холд серверу в `data` не потрапляє.
 */
export function useFetchMonoTransactions(userId: string | null) {
  const applyTombstones = useApplyMonoTombstones(userId);
  return useCallback(
    async (
      range: MonoTransactionsRange,
      opts?: { signal?: AbortSignal },
    ): Promise<MonoTransactionsPage> => {
      const page = await fetchAllMonoTransactionsWithMeta(range, opts);
      await applyTombstones(page.deletedIds);
      return page;
    },
    [applyTombstones],
  );
}
