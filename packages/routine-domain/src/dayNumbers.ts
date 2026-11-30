/**
 * Внутрішня арифметика «номерів днів» для швидких проходів по історії.
 *
 * AI-CONTEXT: `dateKeyMinusDays` / `parseDateKey` будують `Date` на кожен
 * виклик, а `@sergeant/shared` для київських тижнів ще й `Intl.DateTimeFormat`.
 * Прохід по п'яти роках відміток із якорем на кожній відмітці через це
 * коштував секунди. Номер дня (цілі дні від 1970-01-01 за UTC-арифметикою
 * календарної дати) не залежить ні від таймзони, ні від DST: ключ
 * `YYYY-MM-DD` — це календарна дата, а не момент. Не публічне API пакета.
 */

const DAY_MS = 86_400_000;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDateKey(value: unknown): value is string {
  return typeof value === "string" && DATE_KEY_RE.test(value);
}

/** `YYYY-MM-DD` → цілий номер дня (UTC-північ календарної дати). */
export function dayNumberFromKey(key: string): number {
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(5, 7));
  const d = Number(key.slice(8, 10));
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function keyFromDayNumber(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Номер дня понеділка тижня, якому належить `day` (ISO, Пн-перший). */
export function mondayDayNumber(day: number): number {
  // 1970-01-01 — четвер (Пн = 0 ⇒ четвер = 3).
  const weekday = (((day + 3) % 7) + 7) % 7;
  return day - weekday;
}
