/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Число місяця щомісячної звички. Окремого поля в домені немає: розклад
 * бере число з дня `startDate` (`habitScheduledOnDate`, гілка `monthly`), у
 * коротші місяці зсуває на останній день. Тому «Число місяця» у формі лише
 * керує днем дати початку; домен не змінюється.
 *
 * Чиста арифметика над ключами `YYYY-MM-DD`, без `Date`-геттерів: тут немає
 * межі доби, лише календар.
 */

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeap(y) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function parts(key: string): { y: number; m: number; d: number } {
  return {
    y: Number(key.slice(0, 4)),
    m: Number(key.slice(5, 7)),
    d: Number(key.slice(8, 10)),
  };
}

/** Число місяця, яке зараз «тримає» дата початку. */
export function monthlyDayOf(startDate: string): number {
  const d = parts(startDate).d;
  return Number.isFinite(d) && d >= 1 && d <= 31 ? d : 1;
}

/** `true`, якщо `raw` це ціле 1–31. */
export function isValidMonthDay(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= 31;
}

/**
 * Дата початку, що тримає число `day`.
 *
 * - `notBefore: true` (нова звичка): найближча дата з цим числом НЕ раніше
 *   за `baseKey` (сьогодні).
 * - Наявна звичка: форма теж кличе з `notBefore: true` і `baseKey` = поточна
 *   дата початку, тож дата ніколи не їде НАЗАД (минулі відмітки не
 *   переписуємо). `notBefore: false` лишено для місяця `baseKey` як є.
 *
 * Місяць без такого числа (31 у квітні) пропускається вперед: число 31
 * не вміститься в дату лютого, а зсув уперед лише скорочує минулий розклад,
 * тоді як зсув назад додав би «пропущені» дні.
 */
export function startDateForMonthDay(
  day: number,
  baseKey: string,
  notBefore: boolean,
): string {
  const base = parts(baseKey);
  let y = base.y;
  let m = base.m;
  for (let i = 0; i < 24; i++) {
    if (daysInMonth(y, m) >= day) {
      const key = `${y}-${pad2(m)}-${pad2(day)}`;
      if (!notBefore || key >= baseKey) return key;
    }
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return baseKey;
}
