/**
 * Підготовка тексту відповіді до озвучки природним голосом: те, що голоси
 * читають погано (дроби, одиниці, тисячі з пробілом, дати, списки),
 * переписується словами, а довгий текст ріжеться на частини по реченнях.
 *
 * AI-CONTEXT: правила, а не модель: результат має бути передбачуваним і
 * однаковим для всіх провайдерів. ElevenLabs читав «72,4 кг» як «72 кома 4»
 * (прогін власника 2026-12-14), звідси дроби словами. Цілі числа лишаються
 * цифрами: їх усі голоси читають правильно.
 */

type UnitForms = {
  /** Після 1, після 2-4, після 5+ і після дробу (родовий однини). */
  one: string;
  few: string;
  many: string;
  fraction: string;
  feminine?: true;
};

const UNITS: Record<string, UnitForms> = {
  ккал: {
    one: "кілокалорія",
    few: "кілокалорії",
    many: "кілокалорій",
    fraction: "кілокалорії",
    feminine: true,
  },
  кг: {
    one: "кілограм",
    few: "кілограми",
    many: "кілограмів",
    fraction: "кілограма",
  },
  км: {
    one: "кілометр",
    few: "кілометри",
    many: "кілометрів",
    fraction: "кілометра",
  },
  мг: {
    one: "міліграм",
    few: "міліграми",
    many: "міліграмів",
    fraction: "міліграма",
  },
  мл: {
    one: "мілілітр",
    few: "мілілітри",
    many: "мілілітрів",
    fraction: "мілілітра",
  },
  мм: {
    one: "міліметр",
    few: "міліметри",
    many: "міліметрів",
    fraction: "міліметра",
  },
  см: {
    one: "сантиметр",
    few: "сантиметри",
    many: "сантиметрів",
    fraction: "сантиметра",
  },
  грн: {
    one: "гривня",
    few: "гривні",
    many: "гривень",
    fraction: "гривні",
    feminine: true,
  },
  "₴": {
    one: "гривня",
    few: "гривні",
    many: "гривень",
    fraction: "гривні",
    feminine: true,
  },
  год: {
    one: "година",
    few: "години",
    many: "годин",
    fraction: "години",
    feminine: true,
  },
  хв: {
    one: "хвилина",
    few: "хвилини",
    many: "хвилин",
    fraction: "хвилини",
    feminine: true,
  },
  сек: {
    one: "секунда",
    few: "секунди",
    many: "секунд",
    fraction: "секунди",
    feminine: true,
  },
  с: {
    one: "секунда",
    few: "секунди",
    many: "секунд",
    fraction: "секунди",
    feminine: true,
  },
  г: { one: "грам", few: "грами", many: "грамів", fraction: "грама" },
  м: { one: "метр", few: "метри", many: "метрів", fraction: "метра" },
  л: { one: "літр", few: "літри", many: "літрів", fraction: "літра" },
  "%": {
    one: "відсоток",
    few: "відсотки",
    many: "відсотків",
    fraction: "відсотка",
  },
  $: { one: "долар", few: "долари", many: "доларів", fraction: "долара" },
  "€": { one: "євро", few: "євро", many: "євро", fraction: "євро" },
};

/** Довші позначення першими, щоб «кг» не прочиталось як «к» плюс «г». */
const UNIT_PATTERN = "ккал|грн|год|сек|кг|км|мг|мл|мм|см|хв|с|г|м|л|%|₴|\\$|€";
/** Після позначення не має йти літера: «м» у «5 мішків» це не метри. */
const UNIT_END = "(?![\\p{L}\\d])";

/** «5 кг/тиждень», «6 хв/км»: знаменник словами. */
const PER_UNIT: Record<string, string> = {
  день: "на день",
  тиждень: "на тиждень",
  місяць: "на місяць",
  год: "на годину",
  хв: "за хвилину",
  км: "на кілометр",
  кг: "на кілограм",
};

const MONTHS_GENITIVE = [
  "січня",
  "лютого",
  "березня",
  "квітня",
  "травня",
  "червня",
  "липня",
  "серпня",
  "вересня",
  "жовтня",
  "листопада",
  "грудня",
];

const FRACTION_NAMES: Record<number, [string, string]> = {
  1: ["десята", "десятих"],
  2: ["сота", "сотих"],
  3: ["тисячна", "тисячних"],
};

/** 1, 21, 31 (але не 11) узгоджуються як однина. */
function endsLikeOne(n: number): boolean {
  return n % 10 === 1 && n % 100 !== 11;
}

function pluralForm(n: number, unit: UnitForms): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return unit.one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return unit.few;
  return unit.many;
}

/** Жіночий рід для 1 і 2 пишемо словом: «1 гривня» голос читає як «один». */
function feminineCount(n: number): string {
  if (n === 1) return "одна";
  if (n === 2) return "дві";
  return String(n);
}

function decimalToWords(whole: string, fraction: string): string {
  const names = FRACTION_NAMES[fraction.length];
  if (!names) return `${whole},${fraction}`;
  const wholeNumber = Number(whole);
  const fractionNumber = Number(fraction);
  const wholePart =
    wholeNumber === 0
      ? "нуль цілих"
      : `${feminineCount(wholeNumber)} ${endsLikeOne(wholeNumber) ? "ціла" : "цілих"}`;
  const fractionPart = `${feminineCount(fractionNumber)} ${
    endsLikeOne(fractionNumber) ? names[0] : names[1]
  }`;
  return `${wholePart} ${fractionPart}`;
}

/**
 * Переписує числа й позначення словами. Кликати ДО `cleanTextForSpeech`:
 * тут ще потрібні переноси рядків і маркери списків.
 */
export function normalizeTextForSpeech(text: string): string {
  return (
    text
      // Рядок списку чи абзац без крапки має звучати окремим реченням.
      .replace(/([^\s.!?:;,])[ \t]*\n+\s*/g, "$1. ")
      .replace(/\n+\s*/g, " ")
      .replace(/(^|[.!?:;] )(?:[-•–]|\d{1,2}[.)])\s+(?=\p{L})/gu, "$1")
      // «16.12.2026» це дата, а не дріб.
      .replace(
        /(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d|\.\d)/g,
        (match, day: string, month: string, year: string) => {
          const name = MONTHS_GENITIVE[Number(month) - 1];
          const dayNumber = Number(day);
          if (!name || dayNumber < 1 || dayNumber > 31) return match;
          return `${dayNumber} ${name} ${year} року`;
        },
      )
      // Скорочення, які голоси читають по літерах або зі «слеш».
      .replace(/(?<!\p{L})(?:Б\/Ж\/В|БЖВ)(?!\p{L})/gu, "білки, жири, вуглеводи")
      .replace(/(\d)\s?уд\.?\/хв(?!\p{L})/gu, "$1 ударів за хвилину")
      // `cleanTextForSpeech` прибирає «~», і приблизне число стало б точним.
      .replace(/~\s?(?=\d)/g, "приблизно ")
      // «1 250» голос читає як два числа.
      .replace(
        /(?<![\d.,])(\d{1,3})((?:[ \u00a0\u202f]\d{3})+)(?![\d])/g,
        (_match, head: string, rest: string) =>
          head + rest.replace(/[ \u00a0\u202f]/g, ""),
      )
      // Білки, жири, вуглеводи через риску: «120/60/200».
      .replace(
        /(?<![\d/.,])(\d+)\/(\d+)\/(\d+)(?![\d/])/g,
        (match, a: string, b: string, c: string) =>
          c.length === 4 ? match : `${a}, ${b}, ${c}`,
      )
      // «1850/2200 ккал» це скільки з цілі; «1/2 л» це дріб, його не чіпаємо.
      .replace(
        new RegExp(
          `(?<![\\d/.,])(\\d+)\\s?/\\s?(\\d{2,})(?=\\s?(?:${UNIT_PATTERN})${UNIT_END})`,
          "gu",
        ),
        "$1 із $2",
      )
      // Підходи: «4×8» це «4 по 8», а «60 кг × 8» це вага на повторення.
      .replace(/(?<![\d.,])(\d+)\s?[×xXхХ]\s?(?=\d)/g, "$1 по ")
      .replace(
        new RegExp(`(\\d\\s?(?:${UNIT_PATTERN}))\\s?[×xXхХ]\\s?(?=\\d)`, "gu"),
        "$1 на ",
      )
      .replace(
        new RegExp(
          `(\\d\\s?(?:${UNIT_PATTERN}))/(${Object.keys(PER_UNIT).join("|")})${UNIT_END}`,
          "gu",
        ),
        (_match, amount: string, per: string) => `${amount} ${PER_UNIT[per]}`,
      )
      // Дріб із комою завжди; з крапкою лише з одним знаком або перед
      // одиницею, бо «16.12» частіше дата чи версія.
      .replace(
        new RegExp(
          `(?<![\\d.,])(\\d+)([.,])(\\d{1,3})(?!\\d|[.,]\\d|:)(?:\\s?(${UNIT_PATTERN})${UNIT_END})?`,
          "gu",
        ),
        (
          match,
          whole: string,
          separator: string,
          fraction: string,
          unit: string | undefined,
        ) => {
          if (separator === "." && fraction.length !== 1 && !unit) return match;
          const words = decimalToWords(whole, fraction);
          const forms = unit ? UNITS[unit] : undefined;
          return forms ? `${words} ${forms.fraction}` : words;
        },
      )
      .replace(
        new RegExp(`(?<![\\d.,])(\\d+)\\s?(${UNIT_PATTERN})${UNIT_END}`, "gu"),
        (
          match,
          digits: string,
          unit: string,
          offset: number,
          whole: string,
        ) => {
          const forms = UNITS[unit];
          if (!forms) return match;
          const n = Number(digits);
          // «1/2 л»: після дробу одиниця в родовому, «літра».
          if (offset > 0 && whole[offset - 1] === "/") {
            return `${digits} ${forms.fraction}`;
          }
          const count = forms.feminine ? feminineCount(n) : digits;
          return `${count} ${pluralForm(n, forms)}`;
        },
      )
  );
}

/** Перша частина коротка, щоб звук почався швидко. */
const FIRST_CHUNK_MIN = 40;
const CHUNK_TARGET = 200;
const CHUNK_HARD_MAX = 400;
/** Коротший хвіст приклеюється до попередньої частини. */
const TAIL_MIN = 30;

function splitLongSentence(sentence: string): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > CHUNK_HARD_MAX) {
    const window = rest.slice(0, CHUNK_HARD_MAX);
    const cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf(" "));
    const at = cut > CHUNK_TARGET / 2 ? cut + 1 : CHUNK_HARD_MAX;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * Ріже підготовлений текст на частини по межах речень. Кожна частина це
 * окремий запит до сервера: перша звучить за секунду-дві, решта
 * довантажується, поки вона грає.
 */
export function splitSpeechChunks(text: string): string[] {
  const sentences = text
    .split(/(?<=[.!?…])\s+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .flatMap(splitLongSentence);

  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const limit = chunks.length === 0 ? FIRST_CHUNK_MIN : CHUNK_TARGET;
    if (current && current.length >= limit) {
      chunks.push(current);
      current = sentence;
    } else if (
      current &&
      current.length + sentence.length + 1 > CHUNK_HARD_MAX
    ) {
      chunks.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) {
    const last = chunks[chunks.length - 1];
    if (last !== undefined && current.length < TAIL_MIN) {
      chunks[chunks.length - 1] = `${last} ${current}`;
    } else {
      chunks.push(current);
    }
  }
  return chunks;
}
