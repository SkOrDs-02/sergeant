/**
 * Last validated: 2026-07-26
 * Status: Active
 *
 * Маскування даних на дорозі до сторонніх LLM (Anthropic, Voyage).
 *
 * Рішення founder-а 2026-07-25 (#10): **«Імʼя, пошта, телефон. Суми,
 * категорії й назви крамниць ідуть як є — інакше поради пусті.»** Друга
 * половина речення тут не менш важлива за першу: надмірне маскування
 * не «трохи безпечніше», воно ламає рівно ту функцію, заради якої дані
 * взагалі виходять за периметр.
 *
 * Тому маскування розділене на два класи з різною ціною помилки:
 *
 * **Клас А — ідентифікатори, що впізнаються формою.** Пошта, телефон,
 * IBAN, картка, ІПН. Регексп бере їх майже без промахів. Живуть у
 * `pii-mask.ts` (`maskPii`) — тут ми лише переносимо їх на решту шляхів.
 *
 * **Клас Б — відомі значення.** Імʼя контрагента лежить в окремому полі
 * `mono_transaction.counter_name`. Ми не шукаємо «схоже на імʼя» — ми
 * беремо конкретний рядок, який за визначенням є іменем, і вирізаємо
 * саме його. Назва крамниці лишається недоторканою **за побудовою**, а
 * не завдяки вдалому регекспу.
 *
 * **Класу В — імен у вільному тексті («переведи Олі 500») — тут немає, і
 * це рішення власника від 2026-07-26, а не недогляд.** Розпізнати імʼя в
 * довільному реченні можна лише здогадом, а той самий здогад ламає «Кафе
 * Іван» і «Аптека Ганна». Рядок «клас В + повернення імені у відповідь»
 * лежить у беклозі з двома невирішеними питаннями.
 *
 * AI-DANGER: **клас Б застосовується лише до даних машинного походження**
 * — знімка фінансів, результатів інструментів, фактів памʼяті. До тексту,
 * який людина набрала руками, застосовується лише клас А. Причина не
 * технічна: вирізати імʼя з фрази користувача — це вже клас В, тільки без
 * повернення імені у відповідь, тобто AI відповість «[особа] винна тобі
 * 500». Якщо колись знімеш це обмеження — спершу зроби повернення.
 */

import { maskPii } from "./pii-mask.js";

/** Заміна для вирізаного імені контрагента. */
export const PERSON_PLACEHOLDER = "[особа]";

/**
 * Мінімальна довжина відомого значення, яке ми готові вирізати.
 *
 * Коротке значення — це не імʼя, а лотерея: «Ян» чи «Оля» як підрядок
 * трапляється всередині звичайних слів і назв, і одна така заміна псує
 * весь текст. Поріг свідомо консервативний: краще не вирізати рідкісне
 * коротке імʼя, ніж покришити опис кожної другої транзакції.
 */
const MIN_KNOWN_VALUE_LENGTH = 4;

/** Скільки відомих значень максимум беремо в один прохід. */
const MAX_KNOWN_VALUES = 500;

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Відсіює значення, непридатні до вирізання, і сортує решту від довших до
 * коротших.
 *
 * Порядок має значення: «Іван Петренко» мусить бути вирізаний цілим до
 * того, як окремий «Іван» перетворить його на «[особа] Петренко».
 */
export function normalizeKnownValues(
  values: readonly (string | null | undefined)[],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const value = raw.trim();
    if (value.length < MIN_KNOWN_VALUE_LENGTH) continue;
    // Без жодної літери це не імʼя, а код/номер — такі бере клас А.
    if (!/\p{L}/u.test(value)) continue;
    const key = value.toLocaleLowerCase("uk");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  out.sort((a, b) => b.length - a.length);
  return out.slice(0, MAX_KNOWN_VALUES);
}

/**
 * Вирізає з тексту перелічені відомі значення (клас Б).
 *
 * Межі слова задані lookaround-ами по `\p{L}\p{N}`, а не `\b`: `\b` у
 * JavaScript рахує межею будь-який не-ASCII символ, тому `\bІван\b`
 * поводиться на кирилиці не так, як виглядає.
 */
export function redactKnownValues(
  text: string,
  values: readonly string[],
): string {
  if (!text) return text;
  let out = text;
  for (const value of values) {
    // Значення проходить `escapeForRegExp`, а тест «спецсимволи у значенні
    // не стають регекспом» фіксує саме це: імʼя з дужкою інакше зламало б
    // не одне маскування, а весь чат.
    // eslint-disable-next-line security/detect-non-literal-regexp
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeForRegExp(value)}(?![\\p{L}\\p{N}])`,
      "giu",
    );
    out = out.replace(pattern, PERSON_PLACEHOLDER);
  }
  return out;
}

/**
 * Правові форми, після яких стоїть назва бізнесу, а не імʼя людини. Власник
 * (#10): назви крамниць ідуть як є, і ФОП свого імені не втрачає.
 */
const LEGAL_FORMS: ReadonlySet<string> = new Set([
  "тов",
  "фоп",
  "пп",
  "ат",
  "пат",
  "прат",
  "кп",
  "дп",
  "тзов",
  "тдв",
  "го",
  "бф",
  "осбб",
  "llc",
  "ltd",
  "inc",
  "gmbh",
]);

const NAME_WORD = "\\p{Lu}[\\p{L}'ʼ’-]+";
const NAME_INITIAL = "\\p{Lu}\\.";
/**
 * Сторона переказу в банківському описі: «Від: Олена Ш.», «Кому: Іван
 * Петренко», «Переказ від Олега». Клас Б такого не ловить: банк пише імʼя
 * скорочено чи у відмінку, а він шукає точний збіг із `counter_name`.
 *
 * Імʼя тут це 1-4 слова з великої літери або ініціали. Крапка дозволена
 * лише після однієї літери, інакше «Від: Олена. Дякую» зʼїло б і «Дякую».
 * Без прапорця `i`: з `u` він зрівнює `\p{Lu}` з малими літерами.
 */
const TRANSFER_PARTY_SOURCE =
  "(?<![\\p{L}\\p{N}])" +
  "((?:Від|від|ВІД|Кому|кому|КОМУ|Отримувач|Одержувач|Відправник|Платник|From|To)[ \\t]*:[ \\t]*" +
  "|(?:Переказ|переказ) від[ \\t]+)" +
  `((?:${NAME_WORD}|${NAME_INITIAL})(?:[ \\t]*${NAME_INITIAL}|[ \\t]+${NAME_WORD}){0,3})`;
// Джерело складене з літеральних шматків вище, чужого вводу в ньому немає.

const TRANSFER_PARTY = new RegExp(TRANSFER_PARTY_SOURCE, "gu");

const TRANSFER_PARTY_ONCE = new RegExp(TRANSFER_PARTY_SOURCE, "u");

function isLegalForm(name: string): boolean {
  const first = name.split(/[ \t]/u, 1)[0] ?? "";
  return LEGAL_FORMS.has(first.toLocaleLowerCase("uk"));
}

/**
 * Вирізає імʼя сторони переказу після маркера («Від:», «Кому:», «Переказ
 * від»), лишаючи сам маркер. Рішення власника 2026-12-15 (аудит M3).
 *
 * Свідома ціна: бізнес без правової форми після маркера («Від: Укрпошта»)
 * теж стане `[особа]`. Опис без маркера (саме «Олена Ш.») лишається.
 */
export function redactTransferParties(text: string): string {
  if (!text) return text;
  return text.replace(TRANSFER_PARTY, (match, marker: string, name: string) =>
    isLegalForm(name) ? match : `${marker}${PERSON_PLACEHOLDER}`,
  );
}

/** Чи схожий опис на переказ від людини чи людині (маркер плюс імʼя). */
export function hasTransferParty(text: string): boolean {
  const found = TRANSFER_PARTY_ONCE.exec(text);
  return found !== null && !isLegalForm(found[2] ?? "");
}

/**
 * Текст, який людина набрала руками → тільки клас А.
 *
 * Ідемпотентно: повторний виклик нічого не змінює, тож безпечно ставити
 * маску і на межі запиту, і глибше в конвеєрі.
 */
export function maskUserText(text: string): string {
  return maskPii(text);
}

/**
 * Текст машинного походження (знімок фінансів, результат інструмента,
 * опис операції) → клас А, сторона переказу за шаблоном, а з переданими
 * `knownValues` ще й клас Б.
 *
 * Voyage (`embeddings.ts`) сюди не ходить: там `maskUserText`, бо запис
 * факту й пошуковий запит мусять бачити однаковий текст, а вже збережені
 * вектори рахувались під класом А.
 */
export function maskMachineText(
  text: string,
  knownValues: readonly string[] = [],
): string {
  const afterClassA = maskPii(text);
  const afterClassB = knownValues.length
    ? redactKnownValues(afterClassA, knownValues)
    : afterClassA;
  return redactTransferParties(afterClassB);
}
