/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { useFinykSqliteReadTick } from "./sqliteReadGate";
import { getCachedFinykSqliteState } from "./sqliteCacheState";
import {
  readBalanceFirstPaintHidden,
  readPendingBalance,
} from "./balanceMirror";

export { __resetBalanceFirstPaintMirrorForTests } from "./balanceMirror";

export const HIDDEN_AMOUNT_MASK = "••••";

/**
 * Синхронний читач прапорця «Приховувати суми» для поверхонь поза модулем
 * Фінік (хаб), де React-контексту модуля немає. Канон: SQLite warm cache
 * (`finyk_prefs.show_balance`); поки кеш холодний або рядка нема, береться
 * дзеркало першого кадру (див. `FIRST_PAINT_KEY`). Ніколи не показує суми
 * «за замовчуванням», якщо дзеркало каже, що їх ховали.
 */
export function isFinykBalanceHidden(): boolean {
  // Вибір, який ще не ліг у prefs, новіший за кеш.
  const pending = readPendingBalance();
  if (pending !== null) return !pending.showBalance;
  const cached = getCachedFinykSqliteState().showBalance;
  if (cached !== null) return !cached;
  // Дзеркало пише `refreshFinykSqliteState`, не читач (див. `balanceMirror`).
  return readBalanceFirstPaintHidden();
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

// Число з розділювачами розрядів (звичайний/нерозривний/вузький пробіл: `\s`
// їх усі ловить) + валюта ₴ / $ / € / грн, напр. «1 835 ₴», «275,50 ₴»,
// «12.5 $»; а також валюта ПЕРЕД числом («$1,200», «€ 15»). Рядки порад збирає
// пакет insights, тож маскуємо текст. Зайве приховати безпечніше за показати.
const AMOUNT_IN_TEXT =
  /\d[\d\s.,]*\s*(?:₴|\$|€|грн\.?)|(?:\$|€)\s?\d[\d\s.,]*\d|(?:\$|€)\s?\d/g;

/** Замінює суми в готовому тексті на «••••»; решта тексту лишається. */
export function maskAmountsInText(
  text: string,
  hidden = isFinykBalanceHidden(),
): string {
  return hidden ? text.replace(AMOUNT_IN_TEXT, HIDDEN_AMOUNT_MASK) : text;
}
