/**
 * PII masking utilities. Call before any LLM invocation that includes real
 * user data. Keeps enough context for categorisation (merchant keywords) while
 * removing identifiers that could re-identify a person.
 *
 * Masked patterns:
 *  - Email addresses (Latin and Cyrillic local part and domain)
 *  - Telegram handles (`@name`, `t.me/name`)
 *  - Ukrainian phone numbers (compact or with spaces/dashes/brackets, +38/+380)
 *  - IBAN (UA format, compact or grouped with spaces; other countries in the
 *    compact and the printed 4-char-group form)
 *  - International phone numbers written with a leading `+`
 *  - Payment card numbers (13-19 digits, compact or 4x4) that pass the Luhn
 *    checksum
 *  - Ukrainian tax IDs (РНОКПП, 10 digits) that follow a label («ІПН», «код»)
 *    or pass the РНОКПП check digit
 *  - Old-style passport booklets (two Cyrillic capitals and 6 digits)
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
 *
 * Кирилиця (рішення власника 2026-12-15): адреси на кшталт `іван@пошта.укр`
 * проходили повз маску, бо класи були латинські. Тепер літера й цифра це
 * `\p{L}` і `\p{N}`, структура розбору та сама, тож лінійність лишається.
 * Замість `\b` наприкінці стоїть заборона літери, цифри чи `_` далі: `\b`
 * рахує словом лише латиницю і після кириличного TLD не спрацьовував би.
 */
const EMAIL_AT_POSITION =
  /[\p{L}\p{N}._%+-]+@(?:[\p{L}\p{N}-]*\.)+\p{L}{2,}(?![\p{L}\p{N}_])/uy;
const EMAIL_LOCAL_CHAR = /[\p{L}\p{N}._%+-]/u;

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

/**
 * Нік у Telegram: `@name` і посилання `t.me/name` (рішення власника
 * 2026-12-15). Імʼя: латинська літера, далі 4-31 знак з літер, цифр і `_`.
 * Крапка всередині дозволена, щоб нік з іншої мережі (`@olena.k`) не лишав
 * хвоста; крапка наприкінці речення в збіг не входить.
 *
 * Перед `@` не може стояти літера, цифра, `_`, крапка чи `/`: так шматок
 * адреси без TLD («ivan@localhost») і шлях у посиланні ніком не стають.
 * Пошта маскується раніше, тож справжня адреса сюди не доходить.
 */
const HANDLE_NAME = "[A-Za-z](?:[A-Za-z0-9_]|\\.(?=[A-Za-z0-9_])){4,31}";
// Джерело складене з літерального шматка вище, чужого вводу в ньому немає.
const TELEGRAM_HANDLE = new RegExp(
  `(?<![\\p{L}\\p{N}_.@/])@${HANDLE_NAME}(?![A-Za-z0-9_])`,
  "gu",
);
const TELEGRAM_LINK = new RegExp(
  `(?<![\\p{L}\\p{N}.])(?:https?://)?(?:t|telegram)\\.me/${HANDLE_NAME}(?![A-Za-z0-9_])`,
  "giu",
);

/**
 * Паспорт-книжечка: дві великі кириличні літери серії і 6 цифр номера,
 * разом, через пробіл або через «№» (рішення власника 2026-12-15).
 *
 * Запис через пробіл збігається з прийменником перед сумою чи періодом у
 * банківському описі великими літерами («ОПЛАТА ЗА 202611», «ПЕРЕКАЗ НА
 * 150000»), тому для нього діє короткий список слів, які серією не
 * вважаються. Запис разом і через «№» список не зачіпає. Серія малими
 * літерами, закордонний паспорт (латиниця) і ID-картка (9 цифр) сюди не
 * входять: без підпису вони не відрізняються від номера замовлення.
 */
const PASSPORT_BOOKLET =
  /(?<![\p{L}\p{N}])[А-ЯІЇЄҐ]{2}(?:[ \t\u00a0]?№[ \t\u00a0]?|(?<!НА|ЗА|ДО|ПО|ІЗ|ЗІ|ТА|НЕ|ЧИ|ЯК|ЩО|ЦЕ|ТО|БО)[ \t\u00a0])?\d{6}(?!\d)/gu;

/**
 * Контрольна сума Луна. Номер картки її проходить завжди, а випадкове число
 * тієї ж довжини (ТТН, штрихкод, номер замовлення) у дев'яти випадках із
 * десяти ні. Рішення власника 2026-12-15: `[card]` лише для чисел, що її
 * проходять; число без суми йде моделі як є.
 */
function passesLuhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

function maskCardNumber(match: string): string {
  return passesLuhn(match.replace(/\D/g, "")) ? "[card]" : match;
}

/**
 * РНОКПП: 10 цифр після підпису (рішення власника 2026-12-15). Раніше
 * `[taxid]` ставали будь-які 10 цифр, зокрема номер замовлення чи сума в
 * копійках. Число без підпису маскується, лише якщо проходить контрольну
 * суму РНОКПП (`passesTaxIdChecksum` нижче).
 *
 * Між підписом і числом дозволено короткий хвіст без цифр і переводу рядка
 * («ІПН платника: », «код - »); для голого «код» хвіст коротший, бо слово
 * загальне. «Штрихкод» і «промокод» підписом не вважаються: перед підписом
 * не може стояти літера. Хвіст обмежений, старт можливий лише на підписі,
 * тож прохід лінійний.
 */
const TAXID_LABELLED =
  /(?<![\p{L}\p{N}])((?:(?:ІПН|РНОКПП|ІНН|ИНН|ідентифікаційн\p{L}*|податков\p{L}*)[^\d\n]{0,40}?|код\p{L}{0,2}[^\d\n]{0,12}?))(\d{10})(?!\d)/giu;

/**
 * Контрольна цифра РНОКПП: перші 9 цифр з вагами -1, 5, 7, 9, 4, 6, 10, 5,
 * 7, сума за модулем 11, далі за модулем 10. Той самий принцип, що сума
 * Луна для картки: справжній номер проходить завжди, випадкові 10 цифр в
 * одному випадку з десяти. Так ІПН без підпису (призначення платежу виду
 * `;101;3012345670;`) не йде моделі як є, а номер замовлення здебільшого
 * лишається.
 */
const TAXID_WEIGHTS = [-1, 5, 7, 9, 4, 6, 10, 5, 7] as const;

function passesTaxIdChecksum(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < TAXID_WEIGHTS.length; i += 1) {
    sum += (digits.charCodeAt(i) - 48) * (TAXID_WEIGHTS[i] ?? 0);
  }
  const control = (((sum % 11) + 11) % 11) % 10;
  return control === digits.charCodeAt(9) - 48;
}

function maskBareTaxId(match: string): string {
  return passesTaxIdChecksum(match) ? "[taxid]" : match;
}

type Replacement = string | ((match: string, ...groups: string[]) => string);

// Порядок важливий: IBAN до карток (група «4x4» сидить усередині IBAN
// з пробілами), міжнародний телефон з `+` теж до карток, телефони до taxid
// (компактний `0xxxxxxxxx` — теж 10 цифр).
const PATTERNS: [RegExp, Replacement][] = [
  // Telegram handle: right after emails, which are masked before this list
  [TELEGRAM_LINK, "[nick]"],
  [TELEGRAM_HANDLE, "[nick]"],
  // Ukrainian IBAN: UA + 27 digits, optionally grouped with separators
  [IBAN_UA, "[iban]"],
  // IBAN of other countries: before cards for the same reason as IBAN_UA
  [IBAN_FOREIGN, "[iban]"],
  // Phone of any country written with a leading `+`: before cards, otherwise
  // a compact 13-digit number loses its digits to `[card]` and keeps the `+`
  [PHONE_INTERNATIONAL, "[phone]"],
  // Ukrainian number with the `00` international prefix: before cards, it is
  // 14 digits long and no other phone rule starts inside such a run
  [/(?<![\d+])00380\d{9}(?!\d)/g, "[phone]"],
  // Card numbers: 4 groups of 4 digits (with spaces or dashes), Luhn only
  [/\b\d{4}[\s-]\d{4}[\s-]\d{4}[\s-]\d{4}\b/g, maskCardNumber],
  // Card numbers written without separators: 13-19 contiguous digits (PAN),
  // Luhn only
  [/\b\d{13,19}\b/g, maskCardNumber],
  // Phone with separators / brackets / +38 prefix
  [PHONE_WITH_SEPARATORS, "[phone]"],
  // Phone: +380 / 0 prefix + 9 more digits. Compact form inside a slightly
  // longer run («80501234567») still counts. Inside a run with three or more
  // digits before it (a long number that failed Luhn) only a tail with a
  // mobile operator code counts («1230501112233»): any `0` + 9 digits there
  // would turn the tail of every tenth order number into a phone.
  [
    /(?:\+380\d{9}|(?<!\d{3})0\d{9}|(?<=\d{3})0(?:39|50|6[3678]|7[357]|89|9[1-9])\d{7})\b/g,
    "[phone]",
  ],
  // Ukrainian РНОКПП: 10 digits after a label, the label stays
  [TAXID_LABELLED, (_match, label) => `${label ?? ""}[taxid]`],
  // РНОКПП without a label: standalone 10 digits with a valid check digit
  [/\b\d{10}\b/g, maskBareTaxId],
  // Old-style passport booklet: series and number
  [PASSPORT_BOOKLET, "[passport]"],
];

/**
 * Masks PII in a plain-text string. Returns the sanitised string.
 * Safe to call multiple times (idempotent beyond first pass).
 */
export function maskPii(text: string): string {
  let out = maskEmails(text);
  for (const [pattern, replacement] of PATTERNS) {
    out =
      typeof replacement === "string"
        ? out.replace(pattern, replacement)
        : out.replace(pattern, replacement);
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
