/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { useFinykSqliteReadTick } from "./sqliteReadGate";
import { getCachedFinykSqliteState } from "./sqliteReader";
import {
  safeReadStringLSDurable,
  safeWriteStringLSDurable,
} from "@shared/lib/storage/storage";

export const HIDDEN_AMOUNT_MASK = "••••";

/**
 * Дзеркало першого кадру для прапорця «Приховати суми».
 *
 * AI-CONTEXT: справжній стан живе в SQLite (`finyk_prefs.show_balance`), а
 * кеш читання прогрівається асинхронно, тож до прогріву `getCachedFinykSqliteState()`
 * порожній. Колись тут читали сирий LS-ключ `finyk_show_balance_v1`, але писати
 * в нього перестали разом із переходом на SQLite, і холодний старт завжди
 * показував суми. Тепер це власний ключ-дзеркало: його пише ЛИШЕ цей модуль,
 * через durable-хелпер (як тема й `pendingRetroEnd`), щоразу, коли бачить
 * справжнє значення з теплого кешу. Це кеш першого кадру, не джерело правди:
 * SQLite завжди перекриває.
 */
const FIRST_PAINT_KEY = "finyk_show_balance_fp_v1";
/** Старий ключ: читаємо лише як ознаку, що режим колись вмикали. */
const LEGACY_KEY = "finyk_show_balance_v1";

function readFirstPaintHidden(): boolean {
  const mirrored = safeReadStringLSDurable(FIRST_PAINT_KEY);
  if (mirrored !== null) return mirrored === "0";
  // Дзеркала ще нема (перший запуск після оновлення): стара LS-позначка.
  return safeReadStringLSDurable(LEGACY_KEY) === "0";
}

/**
 * Синхронний читач прапорця «Приховувати суми» для поверхонь поза модулем
 * Фінік (хаб), де React-контексту модуля немає. Канон: SQLite warm cache
 * (`finyk_prefs.show_balance`); поки кеш холодний або рядка нема, береться
 * дзеркало першого кадру (див. `FIRST_PAINT_KEY`). Ніколи не показує суми
 * «за замовчуванням», якщо дзеркало каже, що їх ховали.
 */
export function isFinykBalanceHidden(): boolean {
  const cached = getCachedFinykSqliteState().showBalance;
  if (cached !== null) {
    const hidden = !cached;
    // Самолікування: тримаємо дзеркало в унісон із джерелом правди.
    const want = hidden ? "0" : "1";
    if (safeReadStringLSDurable(FIRST_PAINT_KEY) !== want) {
      safeWriteStringLSDurable(FIRST_PAINT_KEY, want);
    }
    return hidden;
  }
  return readFirstPaintHidden();
}

/**
 * Реактивний варіант для React-компонентів модуля: перерендерюється, коли
 * SQLite-кеш прогрівся або користувач перемкнув режим. Для листових
 * компонентів, до яких проп `showBalance` не доходить.
 */
export function useBalanceHidden(): boolean {
  useFinykSqliteReadTick();
  return isFinykBalanceHidden();
}

/** «Сума або маска» для хабу: єдине місце, де вирішується, що друкувати. */
export function maskAmount(text: string, hidden = isFinykBalanceHidden()) {
  return hidden ? HIDDEN_AMOUNT_MASK : text;
}

// Число з розділювачами розрядів + ₴ (NBSP/вузький NBSP/пробіл), напр.
// «1 835 ₴», «275,50 ₴». Рядки порад збирає пакет insights, тож маскуємо текст.
const AMOUNT_IN_TEXT = /\d[\d\s.,]*₴/g;

/** Замінює суми в готовому тексті на «••••»; решта тексту лишається. */
export function maskAmountsInText(
  text: string,
  hidden = isFinykBalanceHidden(),
): string {
  return hidden ? text.replace(AMOUNT_IN_TEXT, HIDDEN_AMOUNT_MASK) : text;
}
