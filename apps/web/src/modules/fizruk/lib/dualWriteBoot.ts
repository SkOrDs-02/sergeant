/**
 * Boot wiring for the Fizruk dual-write context (PR #028 follow-up).
 *
 * Stage 4 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. PR #028 shipped the
 * Fizruk dual-write orchestrator and trigger but never installed the
 * context from the platform bootstrap — so the dual-write pipeline
 * stayed dormant in production. This module closes that gap. Mirror of
 * `apps/web/src/modules/routine/lib/dualWriteBoot.ts`.
 *
 * Stage 8 PR #056f dropped the `isFlagEnabled` callback — the
 * `feature.fizruk.sqlite_v2.dual_write` flag was removed from the
 * registry once it had been default-on with no toggle path remaining.
 * Registration is now `userId`-gated only.
 */

import { safeReadStringSS, safeWriteSS } from "@shared/lib/storage/storage";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { getSqliteDb } from "../../../core/db/sqlite.js";
import {
  registerFizrukDualWriteContext,
  type FizrukDualWriteContext,
} from "./sqliteWriter/index.js";
import { migrateFizruk } from "./clientMigrate.js";

export interface BootFizrukDualWriteInput {
  getUserId(): string | null;
}

/**
 * Засувка «міграції вже прогнано» для шляху ЗАПИСУ.
 *
 * Та сама діра, що була в `routine`, і закрита разом із нею:
 * `getMigrationClient` віддає з'єднання, а не готову схему — таблиці
 * створює асинхронний read-boot. На `kvvfs` прогін устигав раніше за
 * першу дію людини; з базою в OPFS кожен крок їде раунд-тріпом у
 * воркер, і перший запис може випередити міграції. Збій при цьому
 * тихий: `createApplyOps` ловить помилку кожної операції окремо, тож
 * запис «успішний», а в базі порожньо.
 *
 * Тут це ловить лише випадок — тест `deep-module-crud › fizruk` встигає
 * пізніше за міграції, — тож правку зроблено не за червоним гейтом, а
 * тому що місце ідентичне. Розбір: `routine/lib/dualWriteBoot.ts`.
 */
let migrationsApplied = false;

let lastClientTsMs = 0;
const TAB_CLOCK_KEY = "fizruk_client_ts_ms_v1";
// Не переносимо у новий документ довільно далеку дату з пошкодженого
// сховища або після виправлення суттєво неправильного годинника.
const MAX_RELOAD_SKEW_MS = 5 * 60 * 1000;

/**
 * Монотонний годинник для `clientTs`: `max(now, last + 1)`.
 *
 * AI-DANGER: два записи в межах однієї мілісекунди давали РІВНІ мітки.
 * Локальний LWW-гард строгий (`updated_at < clientTs`), тож другий запис
 * локально відкидався, а в outbox їхав безумовно: пристрій і сервер
 * розходились (локально `groups_json = []`, на сервері групи). Строго
 * зростаюча мітка прибирає нічию.
 */
export function monotonicClientTs(nowMs: number = Date.now()): string {
  if (!lastClientTsMs) {
    const previous = Number(safeReadStringSS(TAB_CLOCK_KEY));
    if (
      Number.isSafeInteger(previous) &&
      previous > 0 &&
      previous <= nowMs + MAX_RELOAD_SKEW_MS
    ) {
      lastClientTsMs = previous;
    }
  }
  lastClientTsMs = Math.max(nowMs, lastClientTsMs + 1);
  safeWriteSS(TAB_CLOCK_KEY, String(lastClientTsMs));
  return new Date(lastClientTsMs).toISOString();
}

/**
 * Install the Fizruk dual-write context. Returns a teardown function.
 *
 * The resolvers are intentionally simple — see the routine variant
 * for the rationale on lazy sqlite resolution and live userId reads.
 */
export function bootFizrukDualWrite(
  input: BootFizrukDualWriteInput,
): () => void {
  const ctx: FizrukDualWriteContext = {
    getUserId: () => input.getUserId(),
    getMigrationClient: async (): Promise<SqliteMigrationClient | null> => {
      const handle = await getSqliteDb();
      const client = handle.migrationClient();
      if (!migrationsApplied) {
        await migrateFizruk(client);
        migrationsApplied = true;
      }
      return client;
    },
    getNow: () => monotonicClientTs(),
  };
  return registerFizrukDualWriteContext(ctx);
}

/** Test-only escape hatch — clears the migrations-applied flag. */
export function __resetFizrukDualWriteBootForTests(): void {
  migrationsApplied = false;
  lastClientTsMs = 0;
}
