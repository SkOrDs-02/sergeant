/**
 * Мить запису ручної операції з чату (`create_transaction`).
 *
 * AI-CONTEXT (прогін prod-2026-11-30, P7c): обидва шляхи запису будували мить
 * через `parseKyivDate(день)`, тобто київську північ, і витрата з чату в
 * Фініку стояла о «00:00», навіть коли людина записала її щойно. Серверний
 * шлях робив так завжди: сервер повертає голий `YYYY-MM-DD` і без дати від
 * моделі. Тепер мить будується так само, як у формі ручної витрати
 * (`toExpenseInstant`): сьогодні — реальний час запису, інший день —
 * плейсхолдер «лише день» без вигаданого часу. Час, який назвала модель
 * (`YYYY-MM-DDTHH:MM` за годинником пристрою, ADR-0078), поважаємо.
 */
import { toExpenseInstant } from "../../../../modules/finyk/components/manualExpenseForm";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?$/;

/**
 * День-ключ `YYYY-MM-DD` з `date` інструмента (голий день або день із часом);
 * `undefined`, якщо форма не схожа на жодну з двох.
 */
export function chatExpenseDayKey(date: unknown): string | undefined {
  if (typeof date !== "string") return undefined;
  const value = date.trim();
  if (DAY_RE.test(value)) return value;
  const m = DAY_TIME_RE.exec(value);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
}

/** Мить ISO для запису: див. докстрінг файлу. */
export function chatExpenseInstant(
  date: string | undefined,
  now: Date = new Date(),
): string {
  const value = typeof date === "string" ? date.trim() : "";
  const m = DAY_TIME_RE.exec(value);
  if (m) {
    const [year, month, day, hour, minute] = m.slice(1).map(Number) as [
      number,
      number,
      number,
      number,
      number,
    ];
    const local = new Date(year, month - 1, day, hour, minute);
    // `new Date` мовчки переносить 25:00 чи 31 лютого на інший день; таку
    // мить не пишемо, а беремо день без часу.
    /* eslint-disable sergeant-design/prefer-kyiv-time -- ADR-0078: час, який назвала людина, — час на її годиннику, тож день і година звіряються з пристроєм. */
    const sameDay =
      local.getFullYear() === year &&
      local.getMonth() === month - 1 &&
      local.getDate() === day;
    /* eslint-enable sergeant-design/prefer-kyiv-time */
    if (hour < 24 && minute < 60 && sameDay) return local.toISOString();
  }
  const dayKey = chatExpenseDayKey(value);
  return dayKey ? toExpenseInstant(dayKey, now) : now.toISOString();
}
