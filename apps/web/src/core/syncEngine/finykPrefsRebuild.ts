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
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

/**
 * `onlyIfOdd` - перераховувати лише коли в черзі є оп-и `finyk_prefs` не в
 * `pending` (reject/dead-letter); для оживлення dead-letter (рядки вже знову
 * `pending`) викликай без нього.
 */
export async function rebuildFinykPrefsAfterQueueEvent(
  client: SqliteMigrationClient,
  userId: string,
  options: { onlyIfOdd: boolean },
): Promise<boolean> {
  try {
    if (options.onlyIfOdd) {
      const odd = await client.all<{ x: number }>(
        `SELECT 1 AS x FROM sync_op_outbox
          WHERE table_name = 'finyk_prefs' AND user_id = ?
            AND status != 'pending' LIMIT 1`,
        [userId],
      );
      if (odd.length === 0) return true;
    }
    const { rebuildFinykPrefsView } = await import("./applyPullFinykPrefs.js");
    if (await rebuildFinykPrefsView(client, userId)) {
      const { refreshCachesAfterPull } =
        await import("./refreshCachesAfterPull.js");
      await refreshCachesAfterPull(client, userId, new Set(["finyk_prefs"]));
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Зв'язка для `singleton.ts`: власник - активна партиція, не сесія (перерахунок
 * локальний і має працювати офлайн). `onTick` перевіряє чергу до першого
 * успіху для поточної партиції, а далі після retry/reject. Оживлений dead-letter знову
 * pending: його ефект повернеться з власним рядком знімка після push.
 */
export function createFinykPrefsRebuilder(deps: {
  readonly readPartitionUserId: () => string | null;
  readonly resolveClient: () => Promise<SqliteMigrationClient>;
}): {
  /** Повертає `unsettled` без змін (зручно вбудовувати в існуючий вираз). */
  onTick: (unsettled: boolean) => boolean;
} {
  let checkedUserId: string | null = null;
  let runningUserId: string | null = null;
  let anotherPass = false;

  const run = async (userId: string): Promise<void> => {
    runningUserId = userId;
    try {
      const client = await deps.resolveClient();
      if (deps.readPartitionUserId() !== userId) return;
      const checked = await rebuildFinykPrefsAfterQueueEvent(client, userId, {
        onlyIfOdd: true,
      });
      checkedUserId = checked ? userId : null;
    } catch {
      checkedUserId = null;
    } finally {
      runningUserId = null;
      if (anotherPass) {
        anotherPass = false;
        const currentUserId = deps.readPartitionUserId();
        if (currentUserId) void run(currentUserId);
      }
    }
  };

  return {
    onTick: (unsettled) => {
      const userId = deps.readPartitionUserId();
      if (!userId) {
        checkedUserId = null;
      } else if (runningUserId !== null) {
        if (unsettled || userId !== runningUserId) anotherPass = true;
      } else if (unsettled || checkedUserId !== userId) {
        void run(userId);
      }
      return unsettled;
    },
  };
}
