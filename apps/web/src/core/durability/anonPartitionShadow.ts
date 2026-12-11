/**
 * Last validated: 2026-12-09
 * Status: Active
 *
 * Опортуністичний peek анонімної партиції і позначки User Timing гейта
 * (спека `anonymous-migration-fast-path.md`, PR2/PR3). Peek ставить CLEAN,
 * коли анонімна партиція й так відкрита; гейт на CLEAN іде швидким шляхом
 * (`AnonymousDataMigrationProvider.tsx`). На повному шляху лишається
 * дешевий сторож протухлого CLEAN ({@link reportStaleClean}): на швидкому
 * шляху розвідки нема, а повний шлях з сирим токеном `clean:` означає, що
 * CLEAN протух (старший за 7 діб) або DIRTY-хук пропустив запис.
 */
import { captureException } from "../observability/sentry";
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

/** Токен `clean:` на повному шляху, а розвідка знайшла анонімні рядки. */
export class AnonPartitionStaleCleanError extends Error {
  override name = "AnonPartitionStaleCleanError";
}

/**
 * `rawToken` - {@link readAnonPartitionToken} ДО розвідки. Токен `clean:`
 * (навіть протухлий, що веде на повний шлях) при знайдених рядках означає,
 * що DIRTY-хук пропустив запис: шлемо в Sentry. Ідентифікаторів і вмісту
 * рядків тут немає: лише кількість.
 */
export function reportStaleClean(
  rawToken: string | null,
  sourceRows: number,
): void {
  if (rawToken === null || !rawToken.startsWith("clean:")) return;
  if (sourceRows <= 0) return;
  captureException(
    new AnonPartitionStaleCleanError(
      `flag said clean, probe found ${sourceRows} anonymous rows`,
    ),
    { level: "warning", tags: { area: "anon-gate", shadow: "stale-clean" } },
  );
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
 * AI-DANGER: доказ валідний лише на персистентній партиції
 * (`handle.vfs === "opfs-sahpool"`). Вкладка-послідовник (пул тримає лідер)
 * відкриває `:memory:`-базу: вона порожня за визначенням, а анонімні рядки
 * лежать у файлі лідера. CLEAN із такого доказу пустив би вхід повз перенос.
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
    if (handle.vfs !== "opfs-sahpool") return;
    if ((await preflightAnonymousRows(handle.migrationClient())) !== "empty")
      return;
    if (sqlite.readActiveSqliteUserId() !== null) return;
    if (markAnonPartitionCleanIfUnchanged(token))
      markAnonGate("anon-gate:peek-clean");
  } catch {
    // Peek лише оптимізація: збій лишає стан як був.
  }
}
