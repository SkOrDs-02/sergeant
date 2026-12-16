/**
 * Status: Active
 *
 * Кеш `Intl.DateTimeFormat` і `Intl.NumberFormat`.
 *
 * Створити форматер дорого: рантайм резолвить локаль, часовий пояс і шаблон
 * (у Safari помітно дорожче, ніж у Chrome). Сам `format()` дешевий. Хелпери,
 * що будували новий форматер на кожен виклик, у профілі переходу «модуль →
 * хаб» з'їдали більше часу за весь React-рендер дашборда (`toKyivISODate`
 * 178 мс чистого часу при 6× CPU, замір 2026-12-16): хаб рахує дні в циклах.
 *
 * Ключ: локаль + опції. Набір опцій у продукті скінченний (кілька десятків
 * поєднань), тож кеш не росте без меж.
 *
 * `DateTimeFormat` без явного `timeZone` фіксує зону пристрою в момент
 * створення (ADR-0078: персональні дати в зоні пристрою). Щоб зміна зони
 * посеред сесії PWA (подорож, ручне перемикання) не лишала старий форматер,
 * у ключ такого форматера входить поточне зміщення зони: дешевий
 * `getTimezoneOffset()` замість побудови форматера.
 */

const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();
const numberFormats = new Map<string, Intl.NumberFormat>();

function cacheKey(locale: string, options: object | undefined): string {
  return options ? `${locale}|${JSON.stringify(options)}` : locale;
}

/** Той самий форматер, що й `new Intl.DateTimeFormat(locale, options)`, але один на ключ. */
export function cachedDateTimeFormat(
  locale: string,
  options?: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = options?.timeZone
    ? cacheKey(locale, options)
    : `${cacheKey(locale, options)}@${new Date().getTimezoneOffset()}`;
  let fmt = dateTimeFormats.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, options);
    dateTimeFormats.set(key, fmt);
  }
  return fmt;
}

/** Той самий форматер, що й `new Intl.NumberFormat(locale, options)`, але один на ключ. */
export function cachedNumberFormat(
  locale: string,
  options?: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const key = cacheKey(locale, options);
  let fmt = numberFormats.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, options);
    numberFormats.set(key, fmt);
  }
  return fmt;
}
