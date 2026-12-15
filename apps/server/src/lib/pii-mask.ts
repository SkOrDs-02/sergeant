/**
 * PII masking utilities. Call before any LLM invocation that includes real
 * user data. Keeps enough context for categorisation (merchant keywords) while
 * removing identifiers that could re-identify a person.
 *
 * Masked patterns:
 *  - Email addresses
 *  - Ukrainian phone numbers (compact or with spaces/dashes/brackets, +38/+380)
 *  - IBAN (UA format, compact or grouped with spaces; other countries in the
 *    compact and the printed 4-char-group form)
 *  - International phone numbers written with a leading `+`
 *  - Payment card numbers (4–19 digits separated by spaces/dashes)
 *  - Ukrainian tax IDs (РНОКПП, 10 digits)
 */

/**
 * Email: лінійний за довжиною входу (аудит 2026-10-01, rel-07).
 *
 * Стара форма `\b[a-z0-9._%+\-]+@[a-z0-9.]+\.[a-z]{2,}\b` на кожній позиції
 * рядка з дефісів/крапок без `@` пробігала весь залишок класу й відкочувалась:
 * O(n²), ~7 с на 50 повідомленнях по 8000 символів, синхронно в main thread.
 *
 * Лікування структурне, а не обмеженням довжини: адреса може починатись лише
 * на ПОЧАТКУ прогону символів локальної частини, тож кожен такий прогін
 * сканується один раз, а решта позицій відсікається за O(1). Довжину
 * локальної частини (RFC 64) і доменних міток (63) свідомо НЕ обмежено:
 * обмеження залишило б нешкідливий на вигляд, але нерозмаскований хвіст
 * довгої адреси ("a"×100 + "@x.com" маскувався раніше й мусить маскуватись
 * далі). Мітки домену (можуть бути порожніми, як у старій формі з `..`)
 * завершуються літеральною крапкою, а клас мітки крапки не містить, тож
 * розбір однозначний і відкотів немає. Дефіс у мітці додано навмисно:
 * раніше `user@my-host.com` не маскувався взагалі.
 *
 * Чому цикл із sticky-регексом, а не один `replace` із look-behind: look-behind
 * читає ОРИГІНАЛЬНИЙ рядок, а не межу попереднього збігу. TLD закінчується на
 * `\b`, тож наступним символом може бути `.`, `-`, `+` чи `%`, які самі
 * належать до класу локальної частини. Тоді друга адреса в ланцюжку
 * ("a@x.com.b@y.org", "ivan@gmail.com-olya@gmail.com") не мала дозволеного
 * старту й УХОДИЛА до LLM у відкритому вигляді: регрес приватності проти
 * старої форми. Тому старт дозволено і на початку прогону, і рівно там, де
 * закінчився попередній збіг.
 */
const EMAIL_AT_POSITION = /[a-z0-9._%+-]+@(?:[a-z0-9-]*\.)+[a-z]{2,}\b/iy;
const EMAIL_LOCAL_CHAR = /[a-z0-9._%+-]/i;

function maskEmails(text: string): string {
  if (text.indexOf("@") === -1) return text;
  let out = "";
  let copiedUpTo = 0;
  let lastMatchEnd = -1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (!EMAIL_LOCAL_CHAR.test(ch)) continue;
    const atRunStart =
      i === 0 ||
      i === lastMatchEnd ||
      !EMAIL_LOCAL_CHAR.test(text.charAt(i - 1));
    if (!atRunStart) continue;
    EMAIL_AT_POSITION.lastIndex = i;
    const match = EMAIL_AT_POSITION.exec(text);
    if (match === null) continue;
    out += text.slice(copiedUpTo, i) + "[email]";
    copiedUpTo = i + match[0].length;
    lastMatchEnd = copiedUpTo;
    i = copiedUpTo - 1;
  }
  return copiedUpTo === 0 ? text : out + text.slice(copiedUpTo);
}

/**
 * Телефони й IBAN у тому вигляді, як їх пишуть люди й показують банки
 * (аудит 2026-10-01, priv-19): з пробілами, нерозривними пробілами, дефісами,
 * дужками навколо коду оператора.
 *
 * Роздільник між цифрами — максимум ОДИН символ `[ \t\u00a0-]`, і він
 * не перетинається з `\d`, тож `(?:SEP?\d){N}` розбирається однозначно, без
 * відкотів: кожна стартова позиція коштує O(1), увесь прохід лінійний
 * (див. sec-63, rel-07). Перевід рядка роздільником свідомо НЕ вважається:
 * інакше стовпчик сум на різних рядках склеювався б у «телефон».
 *
 * Телефон: `+38 (0xx) xxx-xx-xx`, `+380 xx xxx xx xx`, `0xx-xxx-xx-xx`,
 * `(0xx) xxx xx xx` і компактні форми. Межі `(?<![\d+])` / `(?!\d)` не дають
 * вирізати «телефон» із середини довшого числа.
 */
const PHONE_WITH_SEPARATORS =
  /(?<![\d+])(?:(?:\+?38[ \t\u00a0-]?)?(?:\(0\d{2}\)|0\d{2})|\+?380[ \t\u00a0-]?(?:\(\d{2}\)|\d{2}))(?:[ \t\u00a0-]?\d){7}(?!\d)/g;

/** IBAN UA: 27 цифр після `UA`, будь-яке групування (зазвичай по 4). */
const IBAN_UA = /\bUA(?:[ \t\u00a0-]?\d){27}(?!\d)/gi;

/**
 * IBAN інших країн (аудит 2026-12-15): рахунок у польському чи німецькому
 * банку для українця за кордоном така сама адреса грошей, як `UA…`.
 *
 * Три запобіжники від хибних спрацювань, бо на відміну від `UA` + 27 цифр
 * тут дозволені літери:
 *  - код країни лише з реєстру IBAN, а не будь-які дві літери;
 *  - лише ВЕЛИКІ літери (так рахунок друкують банки), прапорця `i` немає;
 *  - групи рівно по 4 знаки з щонайбільше одним пробілом між ними, тож
 *    «GT86 TOYOTA SPORT» чи довільний ідентифікатор сюди не лягає.
 *
 * Довжина береться з реєстру IBAN для кожної країни. Без неї хвіст із 1-3
 * знаків зʼїдав суму після рахунку: «PL61…2874 500 грн» ставало «[iban] грн».
 * Вільна гілка наприкінці лишена для рахунку з помилкою в довжині: там
 * зайвий хвіст менша втрата, ніж рахунок без маски. Повтори обмежені,
 * старт можливий лише на коді країни, тож прохід лінійний.
 */
const IBAN_LENGTHS: Readonly<Record<number, string>> = {
  15: "NO",
  16: "BE",
  18: "DK|FI|FO|GL|NL",
  19: "MK|SI",
  20: "AT|BA|EE|KZ|LT|LU|XK",
  21: "CH|HR|LI|LV",
  22: "BG|BH|CR|DE|GB|GE|IE|ME|RS|VA",
  23: "AE|GI|IL|IQ|TL",
  24: "AD|CZ|ES|MD|PK|RO|SA|SE|SK|TN|VG",
  25: "PT|ST",
  26: "IS|TR",
  27: "FR|GR|IT|MC|MR|SM",
  28: "AL|AZ|BY|CY|DO|GT|HU|LB|PL|SV",
  29: "BR|EG|PS|QA",
  30: "JO|KW|MU",
  31: "MT|SC",
  32: "LC",
};
const IBAN_SEP = "[ \\t\\u00a0]?";
/** Рахунок точної довжини: `bban` знаків після коду країни й двох цифр. */
function ibanOfLength(countries: string, length: number): string {
  const bban = length - 4;
  const tail = bban % 4;
  return (
    `(?:${countries})\\d{2}(?:${IBAN_SEP}[A-Z0-9]{4}){${Math.floor(bban / 4)}}` +
    (tail ? `${IBAN_SEP}[A-Z0-9]{${tail}}` : "")
  );
}
const IBAN_EXACT = Object.entries(IBAN_LENGTHS)
  .map(([length, countries]) => ibanOfLength(countries, Number(length)))
  .join("|");
const IBAN_COUNTRIES = Object.values(IBAN_LENGTHS).join("|");
const IBAN_LOOSE = `(?:${IBAN_COUNTRIES})\\d{2}(?:(?:${IBAN_SEP}[A-Z0-9]{4}){3,7}(?:${IBAN_SEP}[A-Z0-9]{1,3})?|(?:${IBAN_SEP}[A-Z0-9]{4}){2}${IBAN_SEP}[A-Z0-9]{3})`;
// Джерело складене з літеральних шматків вище, чужого вводу в ньому немає.
// eslint-disable-next-line security/detect-non-literal-regexp
const IBAN_FOREIGN = new RegExp(
  `\\b(?:${IBAN_EXACT}|${IBAN_LOOSE})(?![A-Za-z0-9])`,
  "g",
);

/**
 * Телефон будь-якої країни в міжнародному записі: `+`, далі 10-15 цифр
 * (аудит 2026-12-15). Українські номери з `+` теж лягають сюди, без `+` їх
 * беруть правила нижче.
 *
 * Поріг у 10 цифр свідомий: сума з плюсом («+12 500 000») має менше, а
 * номери з кодом країни коротшими майже не бувають. Крапка роздільником не
 * вважається, щоб «+12 500 000.00» лишалось сумою. Між цифрами щонайбільше
 * один роздільник, дужка з роздільником перед нею або після неї: три гілки
 * починаються з різних символів, тож розбір однозначний і відкотів немає.
 */
const PHONE_INTERNATIONAL =
  /(?<![\d+])\+\d(?:(?:[ \t\u00a0-]?\(|\)[ \t\u00a0-]?|[ \t\u00a0-])?\d){9,14}(?!\d)/g;

// Порядок важливий: IBAN до карток (група «4x4» сидить усередині IBAN
// з пробілами), міжнародний телефон з `+` теж до карток, телефони до taxid
// (компактний `0xxxxxxxxx` — теж 10 цифр).
const PATTERNS: [RegExp, string][] = [
  // Ukrainian IBAN: UA + 27 digits, optionally grouped with separators
  [IBAN_UA, "[iban]"],
  // IBAN of other countries: before cards for the same reason as IBAN_UA
  [IBAN_FOREIGN, "[iban]"],
  // Phone of any country written with a leading `+`: before cards, otherwise
  // a compact 13-digit number loses its digits to `[card]` and keeps the `+`
  [PHONE_INTERNATIONAL, "[phone]"],
  // Card numbers: 4 groups of 4 digits (with spaces or dashes)
  [/\b\d{4}[\s-]\d{4}[\s-]\d{4}[\s-]\d{4}\b/g, "[card]"],
  // Card numbers written without separators: 13-19 contiguous digits (PAN).
  [/\b\d{13,19}\b/g, "[card]"],
  // Phone with separators / brackets / +38 prefix
  [PHONE_WITH_SEPARATORS, "[phone]"],
  // Phone: +380 / 0 prefix + 9 more digits (compact, incl. inside longer runs)
  [/(?:\+380|0)\d{9}\b/g, "[phone]"],
  // Ukrainian РНОКПП: standalone 10-digit number
  [/\b\d{10}\b/g, "[taxid]"],
];

/**
 * Masks PII in a plain-text string. Returns the sanitised string.
 * Safe to call multiple times (idempotent beyond first pass).
 */
export function maskPii(text: string): string {
  let out = maskEmails(text);
  for (const [pattern, replacement] of PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/**
 * Masks PII in an object's string-valued leaf nodes (shallow + one level deep).
 * Creates a new object — does not mutate the original.
 */
export function maskPiiObject<T extends Record<string, unknown>>(obj: T): T {
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (typeof val === "string") {
      result[key] = maskPii(val);
    } else if (val !== null && typeof val === "object" && !Array.isArray(val)) {
      result[key] = maskPiiObject(val as Record<string, unknown>);
    } else {
      result[key] = val;
    }
  }
  return result as T;
}
