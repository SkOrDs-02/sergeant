/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Перерахунок видимого стану `finyk_prefs` від збереженого знімка після подій
 * черги (reject, dead-letter, оживлення dead-letter, старт). Схема - у
 * `applyPullFinykPrefs.ts`.
 *
 * AI-DANGER: легкий модуль без статичних імпортів формату дельти: важкий
 * `applyPullFinykPrefs.js` вантажиться динамічно, і лише коли є що перераховувати.
 */
import type { SyncEnginePushDeps } from "@sergeant/api-client";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

/**
 * `onlyIfOdd` - перераховувати лише коли в черзі є оп-и `finyk_prefs` не в
 * `pending` (reject/dead-letter); для оживлення dead-letter (рядки вже знову
 * `pending`) викликай без нього.
 */
export async function rebuildFinykPrefsAfterQueueEvent(
  client: SqliteMigrationClient,
  userId: string,
  options: { onlyIfOdd: boolean; requireMerged?: boolean },
): Promise<void> {
  try {
    if (options.onlyIfOdd) {
      const odd = await client.all<{ x: number }>(
        `SELECT 1 AS x FROM sync_op_outbox
          WHERE table_name = 'finyk_prefs' AND user_id = ?
            AND status != 'pending' LIMIT 1`,
        [userId],
      );
      if (odd.length === 0) return;
    }
    const { rebuildFinykPrefsView } = await import("./applyPullFinykPrefs.js");
    if (
      await rebuildFinykPrefsView(client, userId, {
        requireMerged: options.requireMerged === true,
      })
    ) {
      const { refreshCachesAfterPull } =
        await import("./refreshCachesAfterPull.js");
      await refreshCachesAfterPull(client, userId, new Set(["finyk_prefs"]));
    }
  } catch {
    /* перерахунок наздожене наступна подія черги */
  }
}

/**
 * Зв'язка для `singleton.ts`: власник - активна партиція, не сесія (перерахунок
 * локальний і має працювати офлайн). `onTick` перераховує на першому тіку після
 * старту і далі лише коли тік мав retry/reject. Оживлений dead-letter знову
 * pending: його ефект повернеться з власним рядком знімка після push.
 */
export function createFinykPrefsRebuilder(deps: {
  readonly readPartitionUserId: () => string | null;
  readonly resolveClient: () => Promise<SqliteMigrationClient>;
}): {
  /** Повертає `unsettled` без змін (зручно вбудовувати в існуючий вираз). */
  onTick: (unsettled: boolean) => boolean;
  /**
   * Обгортка `pushDeps`: запам'ятовує рядки `finyk_prefs` кожного drain і після
   * ack (`markSuccess`/`markSuccessBatch`) складає їх у локальну базу
   * перерахунку (`foldAckedFinykPrefsOps`). Помилка складання ack не ламає.
   */
  wrapPushDeps: (pd: SyncEnginePushDeps) => SyncEnginePushDeps;
  /** Після успішного pull: якщо були ack-и prefs, перерахувати видимий стан. */
  afterPull: () => void;
} {
  let booted = false;
  let ackedSincePull = false;
  const prefsRowsById = new Map<number, Record<string, unknown>>();
  const run = (onlyIfOdd: boolean): void => {
    const userId = deps.readPartitionUserId();
    if (!userId) return;
    void deps
      .resolveClient()
      .then((client) =>
        rebuildFinykPrefsAfterQueueEvent(client, userId, { onlyIfOdd }),
      )
      .catch(() => undefined);
  };
  return {
    onTick: (unsettled) => {
      if (unsettled || !booted) {
        booted = true;
        run(true);
      }
      return unsettled;
    },
    wrapPushDeps: (pd) => {
      const fold = async (ids: readonly number[]): Promise<void> => {
        const rows: Record<string, unknown>[] = [];
        for (const id of ids) {
          const row = prefsRowsById.get(id);
          if (row) {
            rows.push(row);
            prefsRowsById.delete(id);
          }
        }
        if (rows.length === 0) return;
        ackedSincePull = true;
        const userId = deps.readPartitionUserId();
        if (!userId) return;
        try {
          const client = await deps.resolveClient();
          const { foldAckedFinykPrefsOps } =
            await import("./applyPullFinykPrefs.js");
          await foldAckedFinykPrefsOps(client, userId, rows);
        } catch {
          /* ack важливіший за локальну базу: перерахунок без неї лише обережніший */
        }
      };
      return {
        ...pd,
        drain: async (...args: Parameters<SyncEnginePushDeps["drain"]>) => {
          const drained = await pd.drain(...args);
          prefsRowsById.clear();
          for (const r of drained) {
            if (r.table === "finyk_prefs")
              prefsRowsById.set(r.id, r.row as Record<string, unknown>);
          }
          return drained;
        },
        markSuccess: async (id: number) => {
          await pd.markSuccess(id);
          await fold([id]);
        },
        ...(pd.markSuccessBatch
          ? {
              markSuccessBatch: async (ids: readonly number[]) => {
                await pd.markSuccessBatch?.(ids);
                await fold(ids);
              },
            }
          : {}),
      };
    },
    afterPull: () => {
      if (!ackedSincePull) return;
      ackedSincePull = false;
      const userId = deps.readPartitionUserId();
      if (!userId) return;
      void deps
        .resolveClient()
        .then((client) =>
          rebuildFinykPrefsAfterQueueEvent(client, userId, {
            onlyIfOdd: false,
            requireMerged: true,
          }),
        )
        .catch(() => undefined);
    },
  };
}
