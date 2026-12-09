/**
 * Last validated: 2026-11-25
 * Status: Active
 *
 * Опортуністичний peek анонімної партиції і позначки User Timing гейта
 * (спека `anonymous-migration-fast-path.md`, PR2/PR3). Peek ставить CLEAN,
 * коли анонімна партиція й так відкрита; гейт на CLEAN іде швидким шляхом
 * (`AnonymousDataMigrationProvider.tsx`). Тіньову звірку PR2
 * (`AnonPartitionStaleCleanError`) знято в PR3: на швидкому шляху розвідки
 * нема, тож порівнювати нема з чим.
 */
import { preflightAnonymousRows } from "./anonymousPartitionPreflight.js";
import {
  markAnonPartitionCleanIfUnchanged,
  readAnonPartitionState,
  readAnonPartitionToken,
} from "./anonPartitionState.js";

/** Позначка User Timing; без User Timing просто не зʼявиться. */
export function markAnonGate(name: string): void {
  try {
    performance.mark(name);
  } catch {
    // Без User Timing позначка просто не зʼявиться.
  }
}

/** Затримка peek після анонімного буту: не конкурувати з першим рендером. */
export const ANON_PEEK_DELAY_MS = 3000;

/**
 * Перевірити анонімну партицію, поки вона й так активна (людина на
 * `/sign-in` чи в застосунку без акаунта), і поставити CLEAN, якщо preflight
 * ДОВІВ, що переносити нічого.
 *
 * AI-DANGER: перевіряємо, що активна саме анонімна партиція, до і після
 * відкриття бази: інакше preflight ішов би по файлу акаунта. Якщо посеред
 * peek стався вхід, хендл закриється, запит кине, і стан не зміниться.
 *
 * Відхилення від таблиці переходів спеки: peek ставить CLEAN і з DIRTY, не
 * лише з UNKNOWN. Доказ той самий, що в повної розвідки для переходу
 * DIRTY → CLEAN (preflight `"empty"` = повні журнали міграцій і жодного
 * рядка `local-anon`), а порівняння-і-запис ловить запис посеред peek. Без
 * цього DIRTY від міграцій схем на анонімному буті (вони пишуть у модульні
 * таблиці) закривав би швидкий шлях саме на свіжому пристрої.
 */
export async function peekAnonymousPartition(): Promise<void> {
  try {
    if (readAnonPartitionState() === "clean") return;
    const sqlite = await import("../db/sqlite.js");
    if (sqlite.readActiveSqliteUserId() !== null) return;
    const token = readAnonPartitionToken();
    const handle = await sqlite.getSqliteDb();
    if (sqlite.readActiveSqliteUserId() !== null) return;
    if ((await preflightAnonymousRows(handle.migrationClient())) !== "empty")
      return;
    if (sqlite.readActiveSqliteUserId() !== null) return;
    if (markAnonPartitionCleanIfUnchanged(token))
      markAnonGate("anon-gate:peek-clean");
  } catch {
    // Peek лише оптимізація: збій лишає стан як був.
  }
}
