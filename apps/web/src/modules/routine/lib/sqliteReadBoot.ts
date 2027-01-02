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
import { ROUTINE_EVENT } from "@sergeant/routine-domain";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { recordReadFallback } from "../../../core/observability/dualWriteTelemetry.js";
import {
  getSqliteDb,
  readActiveSqliteUserId,
} from "../../../core/db/sqlite.js";
import { migrateRoutine } from "./clientMigrate.js";
import { registerRealEntryCounter } from "../../../core/onboarding/realEntryProbe.js";
import {
  markRoutineReadBootExhausted,
  resetRoutineReadBootForUserChange,
} from "./readBootState.js";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  getCachedSqliteRoutineState,
  holdRoutineColdPatchAfterBootFailure,
  isRoutineSqliteReadUser,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
  setRoutineSqliteReadUser,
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

/**
 * Затримки повторів читання диска після збою буту (ревʼю 2026-11-29, N1/N2).
 * Збій `getSqliteDb` на буті транзієнтний (наступний виклик проходить), тож
 * диск пробуємо прочитати ще, а не лишаємо сесію «холодною» назавжди. Кількість
 * спроб обмежена: якщо диск недоступний усю сесію, патч лишається в журналі, і
 * наступний старт його накладе.
 */
export const ROUTINE_BOOT_RETRY_DELAYS_MS: readonly number[] = [
  2_000, 10_000, 30_000,
];

let booted = false;
let bootEpoch = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function cancelBootRetry(): void {
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

/** Одне читання диска: відкрити базу, мігрувати, прогріти обидва кеші. */
async function readDiskOnce(userId: string): Promise<void> {
  const handle = await getSqliteDb();
  const client = handle.migrationClient();
  await migrateRoutine(client);
  if (!isRoutineSqliteReadUser(userId)) return;

  // Stage 10: також прогріваємо full-state кеш (habits, tags, categories,
  // prefs, habitOrder, completionNotes). Обидва читання йдуть паралельно:
  // раніше друге стартувало лише після відповіді першого, і це був зайвий
  // раунд-тріп у воркер (на холодному старті гостя читання входить у ~3 с
  // до першого кадру зі звичками).
  await Promise.all([
    refreshSqliteCompletions(client, userId),
    refreshSqliteRoutineState(client, userId),
  ]);
}

function scheduleBootRetry(
  userId: string,
  attempt: number,
  partition: string | null = readActiveSqliteUserId(),
): void {
  const epoch = bootEpoch;
  const isCurrent = () =>
    epoch === bootEpoch && isRoutineSqliteReadUser(userId);
  const delay = ROUTINE_BOOT_RETRY_DELAYS_MS[attempt];
  if (delay === undefined) {
    recordReadFallback("routine", "boot-retries-exhausted");
    markRoutineReadBootExhausted(); // імпорт бекапу каже правду, а не «скоро»
    return;
  }
  cancelBootRetry();
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (booted || !isCurrent()) return;
    // AI-DANGER: гість входить в акаунт БЕЗ reload (`AuthContext`), тож між
    // збоєм і повтором активна партиція SQLite могла змінитись. Повтор із
    // `userId` гостя прочитав би порожні рядки з бази акаунта, і корекція
    // порядку затерла б справжній порядок (та пішла б в outbox). Партиція
    // інша: повтори скасовуємо, диск під новим користувачем читає sync-pull.
    if (readActiveSqliteUserId() !== partition) {
      recordReadFallback("routine", "boot-retry-cancelled-user-changed");
      return;
    }
    void readDiskOnce(userId).then(
      () => {
        if (!isCurrent()) return;
        booted = true;
        recordReadFallback("routine", "boot-recovered-on-retry");
        // Кеш прогрітий уже після першого кадру: екран перечитує стан.
        try {
          window.dispatchEvent(new CustomEvent(ROUTINE_EVENT));
        } catch {
          /* без window (тести, воркер) сповіщати нікого */
        }
        emitHubBus("storageUpdated", undefined);
      },
      () => {
        if (isCurrent()) scheduleBootRetry(userId, attempt + 1, partition);
      },
    );
  }, delay);
}

/**
 * Перехід гість → акаунт БЕЗ reload (`AuthContext`: `anon → user` навмисно не
 * робить teardown, щоб перенос анонімних даних встиг). Модульний стан read-path
 * лишається від гостя: кеш тримає його дані, прапор «диск прочитано» і
 * незастосований холодний патч (порядок/prefs) теж його. Патч гостя НЕ можна
 * накладати на базу акаунта: перенос гостьових даних (`anonymousDataMigration`)
 * їде рядками таблиць, а патчу в таблиці немає. Тому на зміну id скидаємо read-
 * path цілком: кеші, патч, `touched`, boot-прапор, повтори і рішення read-boot
 * (екрани знову показують «Завантажую…», запис чекає читання). Далі hook бутить
 * диск під новим id (партицію до цього вже перемкнув перенос). Журнал гостя
 * (`local-anon`) не чіпаємо: це його дані. Викликати ДО `markRoutineReadBootStarted`.
 * Повертає `true`, коли скидання було.
 */
export function prepareRoutineReadPathForUser(userId: string): boolean {
  const previous = setRoutineSqliteReadUser(userId);
  if (previous === null || previous === userId) return false;
  bootEpoch += 1;
  cancelBootRetry();
  booted = false;
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  resetRoutineReadBootForUserChange();
  return true;
}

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
  if (!userId || !isRoutineSqliteReadUser(userId)) return false;
  cancelBootRetry();
  const epoch = bootEpoch;
  const isCurrent = () =>
    epoch === bootEpoch && isRoutineSqliteReadUser(userId);

  try {
    await readDiskOnce(userId);
    if (!isCurrent()) return false;
    booted = true;
    return true;
  } catch (err) {
    if (!isCurrent()) return false;
    logger.warn(
      "[routine.sqliteRead] boot failed, falling back to LS",
      err instanceof Error ? err.message : err,
    );
    recordReadFallback(
      "routine",
      err instanceof Error ? `boot-failed: ${err.message}` : "boot-failed",
    );
    // AI-DANGER: на збої буту whole-blob рядки (порядок, prefs) НЕ пишемо: кеш
    // холодний, і блоб із нього затер би справжні на диску (і пішов би в outbox
    // на інші пристрої). Намір людини лишається патчем у памʼяті й журналі;
    // його накладе наступне ВДАЛЕ читання диска (повтор нижче або наступний старт).
    if (holdRoutineColdPatchAfterBootFailure()) {
      recordReadFallback("routine", "boot-failed-cold-patch-held");
    }
    scheduleBootRetry(userId, 0);
    return false;
  }
}

/** Test helper — reset boot state between specs. */
export function __resetSqliteReadBootForTests(): void {
  booted = false;
  bootEpoch += 1;
  setRoutineSqliteReadUser(null);
  cancelBootRetry();
}
