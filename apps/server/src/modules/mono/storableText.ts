import { z } from "zod";

// Postgres не приймає U+0000 ні в TEXT, ні в JSONB, а одинокий сурогат ламає
// JSONB (`raw`). Той самий критерій, що `hasUnstorableText` у синку.
const UNSTORABLE_TEXT_RE =
  // eslint-disable-next-line no-control-regex -- U+0000 і є тим, що шукаємо.
  /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Рядок, який Postgres збереже: U+0000 вирізано, одинокий сурогат замінено на
 * U+FFFD. Операцію банку чистимо, а не відкидаємо: відмова тут термінальна
 * (вебхук після не-2xx ретраїть і зрештою вимикається, сторінка бекфілу
 * відкочується цілою), а реалістичний тригер - назва мерчанта, обрізана
 * банком посеред емодзі.
 */
const REPLACEMENT_CHAR = String.fromCharCode(0xfffd);

export function storableText(value: string): string {
  return value.replace(UNSTORABLE_TEXT_RE, (c) =>
    c === "\u0000" ? "" : REPLACEMENT_CHAR,
  );
}

/** Рядкове поле операції Monobank: очищене, потім перевірене на довжину. */
export const storableString = (max: number, min = 0) =>
  z.string().transform(storableText).pipe(z.string().min(min).max(max));

/** Копія об'єкта з очищеними рядками на будь-якій глибині. */
export function storableRow<T>(row: T): T {
  return JSON.parse(
    JSON.stringify(row, (_key, v: unknown) =>
      typeof v === "string" ? storableText(v) : v,
    ),
  ) as T;
}
