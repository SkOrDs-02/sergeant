/**
 * Boot wiring for the SQLite read path (PR #025).
 *
 * Called once from `RoutineApp` (or the module bootstrap) after the
 * React-Query `me` cache and the sqlite-wasm singleton are available.
 *
 * Stage 8 PR #057r-flag dropped `feature.routine.sqlite_v2.read_sqlite`
 * — boot is now unconditional once `userId` is known.
 *
 * On success it performs the initial `refreshSqliteRoutineState()` /
 * `refreshSqliteCompletions()` so the cache is warm before the first
 * render; `loadRoutineState()` then overlays the cached values onto
 * `defaultRoutineState()` (no LS read).
 *
 * The function is idempotent — calling it twice is a no-op on the
 * second call.
 *
 * Stage 8 PR #057r-tombstone originally also added a residual-import
 * drain here so any leftover `hub_routine_v1` LS blob was bulk-imported
 * into SQLite (with a stale LWW timestamp) and then deleted before the
 * first cache refresh (`importRoutineResidualFromLs`,
 * `./residualImport.ts`). That one-time pre-beta drain was removed
 * 2026-08 once no testers were left with pre-SQLite LS data to migrate
 * — see git history for the prior implementation.
 *
 * Тут же колись стояв місток демо-сіду (`importRoutineDemoSeed`), який
 * доносив засіяний LS-payload до SQLite під демо-прапорцем. Демо-режим
 * знято 2026-09-17 разом із ним — залишків цього шляху в модулі немає.
 */

import { logger } from "@shared/lib";
import { recordReadFallback } from "../../../core/observability/dualWriteTelemetry.js";
import { getSqliteDb } from "../../../core/db/sqlite.js";
import { migrateRoutine } from "./clientMigrate.js";
import { registerRealEntryCounter } from "../../../core/onboarding/realEntryProbe.js";
import {
  getCachedSqliteRoutineState,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
  releaseRoutineColdPatchAfterBootFailure,
} from "./sqliteReader.js";

// AI-CONTEXT: FTUX-детекція «чи є справжні записи» читає канонічний
// warm-cache через реєстр (`core/onboarding/realEntryProbe`), а не
// tombstone-нутий LS-ключ `hub_routine_v1`. Реєструємось на module-scope:
// цей файл вантажиться лише у складі лінивого boot-кластера модуля,
// тож хабовий eager-чанк нових ребер не отримує.
registerRealEntryCounter(
  "routine",
  () => getCachedSqliteRoutineState().habits.length,
);

let booted = false;

/**
 * Initialise the SQLite read path.
 *
 * @param userId - The authenticated user's id (from the `me` query).
 *   When `null` the boot is skipped (pre-auth window).
 * @returns `true` if the SQLite read path was activated.
 */
export async function bootSqliteReadPath(
  userId: string | null,
): Promise<boolean> {
  if (booted) return false;
  if (!userId) return false;

  try {
    const handle = await getSqliteDb();
    const client = handle.migrationClient();
    await migrateRoutine(client);

    // Stage 10: також прогріваємо full-state кеш (habits, tags, categories,
    // prefs, habitOrder, completionNotes). Обидва читання йдуть паралельно:
    // раніше друге стартувало лише після відповіді першого, і це був зайвий
    // раунд-тріп у воркер (на холодному старті гостя читання входить у ~3 с
    // до першого кадру зі звичками).
    await Promise.all([
      refreshSqliteCompletions(client, userId),
      refreshSqliteRoutineState(client, userId),
    ]);

    booted = true;
    return true;
  } catch (err) {
    logger.warn(
      "[routine.sqliteRead] boot failed, falling back to LS",
      err instanceof Error ? err.message : err,
    );
    recordReadFallback(
      "routine",
      err instanceof Error ? `boot-failed: ${err.message}` : "boot-failed",
    );
    // Диск прочитати неможливо: порядок і prefs, які людина вже виставила в
    // холодному кеші, пишемо з того, що є (інакше вони не збережуться ніколи).
    if (releaseRoutineColdPatchAfterBootFailure()) {
      recordReadFallback("routine", "boot-failed-cold-blobs-written-unread");
    }
    return false;
  }
}

/** Test helper — reset boot state between specs. */
export function __resetSqliteReadBootForTests(): void {
  booted = false;
}
