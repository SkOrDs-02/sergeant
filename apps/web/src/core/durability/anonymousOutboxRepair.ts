/**
 * Last validated: 2026-12-09
 * Status: Active
 *
 * Швидкий шлях гейта (PR3 спеки `anonymous-migration-fast-path.md`): лагодить
 * привиди черги, які повна розвідка лагодила б у порожній гілці
 * `runMigration`. Окремий модуль: `anonymousDataMigration.ts` на межі
 * `max-lines`.
 */
import { rekeyStuckOutboxRows } from "./anonymousDataMigration.js";

/**
 * Працює лише коли активна партиція вже `userId` (її активує
 * `bootSyncForUser`). Ніколи не кидає: збій не має шкодити старту.
 */
export async function repairStuckOutboxForUser(userId: string): Promise<void> {
  try {
    const sqlite = await import("../db/sqlite.js");
    if (sqlite.readActiveSqliteUserId() !== userId) return;
    const handle = await sqlite.getSqliteDb();
    // `getSqliteDb()` міг завершитись уже після перемикання (вихід, інший
    // акаунт): звіряємо партицію ще раз, щоб не лагодити чужу чергу.
    if (sqlite.readActiveSqliteUserId() !== userId) return;
    await rekeyStuckOutboxRows(handle.migrationClient(), userId);
  } catch {
    // Прибирання після успіху: збій не має шкодити старту.
  }
}
