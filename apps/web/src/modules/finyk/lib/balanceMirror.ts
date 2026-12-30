/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { STORAGE_KEYS } from "@sergeant/shared";
import {
  safeReadStringLSDurable,
  safeRemoveLSDurable,
  safeWriteStringLSDurable,
} from "@shared/lib/storage/storage";

/**
 * Дзеркало першого кадру для прапорця «Приховати суми».
 *
 * AI-CONTEXT: справжній стан живе в SQLite (`finyk_prefs.show_balance`), а кеш
 * читання прогрівається асинхронно, тож до прогріву він порожній. Дзеркало
 * пишеться В ОДНОМУ місці поза рендером: `refreshFinykSqliteState` одразу
 * після публікації кешу (тож і після перемикання режиму в Налаштуваннях).
 * Читач (`isFinykBalanceHidden`) лише читає. Це кеш першого кадру, не джерело
 * правди: SQLite завжди перекриває.
 */

/** Записує дзеркало з теплого значення кешу (`null` = рядка prefs нема). */
export function writeBalanceFirstPaintMirror(showBalance: boolean | null) {
  if (showBalance === null) return;
  const want = showBalance ? "1" : "0";
  if (
    safeReadStringLSDurable(STORAGE_KEYS.FINYK_SHOW_BALANCE_FIRST_PAINT) !==
    want
  ) {
    safeWriteStringLSDurable(STORAGE_KEYS.FINYK_SHOW_BALANCE_FIRST_PAINT, want);
  }
}

/** Дзеркало або стара LS-позначка (якщо дзеркала ще нема): чи суми приховано. */
export function readBalanceFirstPaintHidden(): boolean {
  const mirrored = safeReadStringLSDurable(
    STORAGE_KEYS.FINYK_SHOW_BALANCE_FIRST_PAINT,
  );
  if (mirrored !== null) return mirrored === "0";
  // Перший запуск після оновлення: стара LS-позначка.
  return safeReadStringLSDurable(STORAGE_KEYS.FINYK_SHOW_BALANCE) === "0";
}

/**
 * Вибір «Приховати суми», зроблений до першого pull. У `finyk_prefs` він ще
 * не потрапив (`prefsWriteGate`), тож ні кеш, ні дзеркало про нього не
 * знають. Без цього запису Головна показувала суми попри ввімкнений
 * перемикач, а перезавантаження вимикало і його (2026-12-30).
 *
 * `userId` звіряє той, хто відновлює зміну (`restorePendingFinykBalance`);
 * вихід з акаунта стирає ключ разом з іншими.
 */
interface PendingBalance {
  userId: string;
  showBalance: boolean;
}

export function readPendingBalance(): PendingBalance | null {
  const raw = safeReadStringLSDurable(STORAGE_KEYS.FINYK_SHOW_BALANCE_PENDING);
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as Partial<PendingBalance> | null;
    return typeof v?.userId === "string" && typeof v.showBalance === "boolean"
      ? { userId: v.userId, showBalance: v.showBalance }
      : null;
  } catch {
    return null;
  }
}

export function writePendingBalance(pending: PendingBalance): void {
  safeWriteStringLSDurable(
    STORAGE_KEYS.FINYK_SHOW_BALANCE_PENDING,
    JSON.stringify(pending),
  );
}

export function clearPendingBalance(): void {
  safeRemoveLSDurable(STORAGE_KEYS.FINYK_SHOW_BALANCE_PENDING);
}

/** Для тестів: скидає дзеркало першого кадру. */
export function __resetBalanceFirstPaintMirrorForTests(): void {
  safeRemoveLSDurable(STORAGE_KEYS.FINYK_SHOW_BALANCE_FIRST_PAINT);
}
