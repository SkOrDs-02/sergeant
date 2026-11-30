/**
 * Last validated: 2026-11-19
 * Status: Active
 *
 * Як розкласти уточнюючі питання моделі під аналізом фото.
 *
 * **Порцію питаємо один раз.** У картці є постійне числове поле порції, а
 * модель, побачивши невідому вагу, питала те саме своїми словами («Яка
 * приблизна вага страви на тарілці?») — два поля під одне число (фідбек
 * власника 2026-11-19). Рішення власника: модель ПИТАЄ про порцію, але поле
 * одне. Тому її питання про вагу всієї страви не стає окремим текстовим
 * полем, а підписує саме числове поле порції; відповідь іде і як
 * `portion_grams`, і як відповідь на це питання в `qna` (див.
 * `usePhotoAnalysis.refinePhoto`), тож модель бачить, що її питання закрите.
 *
 * Питання про вагу ОКРЕМОЇ позиції на тарілці з кількома стравами («Скільки
 * грамів рису?») — не дубль: поле порції — це вага всієї тарілки. Таке
 * питання лишається звичайним текстовим уточненням.
 */

/** Стільки решти питань картка показує й відправляє в перерахунок. */
export const MAX_PHOTO_QUESTIONS = 6;

// `\b` у JS бачить межу слова лише для ASCII, тож межу перед кириличним
// словом задає явна «не-літера або початок рядка».
const WEIGHT_QUESTION_RE =
  /(^|[^\p{L}])(ваг[аиуіо]|вазі|важит|важил|важив|грам|weigh|gram)/iu;

// «Яка порція?» / «Який розмір порції?» — та сама вага іншими словами. Але
// «скільки соусу» чи «яка олія» сюди не потрапляють: там немає слова «порці».
const PORTION_SIZE_RE =
  /(^|[^\p{L}])(як[аийо]\p{L}*|розмір\p{L}*)\s+(\p{L}+\s+){0,2}порці/iu;

// Питання, що прямо говорить про всю страву / тарілку / порцію цілком.
const WHOLE_PLATE_RE =
  /(^|[^\p{L}])(страв|тарілк|тарілц|всього|усього|загалом|разом|вс[іє]єї|усієї|ціл(ої|ого)|цієї\s+порці)/iu;

// Слово «вага/грам/порція/штук» і наступне за ним слово: якщо воно не службове,
// це названий продукт («грамів соусу», «порції гречки», «важить рис»).
const WEIGHT_THEN_WORD_RE =
  /(?:порці\p{L}*|ваг\p{L}*|важ\p{L}*|грам\p{L}*|штук\p{L}*|weigh\p{L}*|gram\p{L}*)(?=\s+(\p{L}+))/giu;

// Прийменник + «страві/тарілці»: це місце продукту, а не ознака всієї тарілки.
const PLACE_PHRASE_RE =
  /(^|[^\p{L}])(на|в|у|по|in|on)\s+(страв\p{L}*|тарілц\p{L}*|тарілк\p{L}*|the\s+(?:dish|plate))/giu;

// Слово після міри, яке НЕ називає продукт: слова про страву загалом
// (порція, страва, тарілка, блюдо, їжа, все/уся, ця/цей), службові слова й
// дієслова-звʼязки («важить», «становить», «має», «складає», «містить», «є»).
const GENERIC_WORD_RE =
  /^(на|у|в|по|це|ця|цей|цю|ці|цієї|цього|цій|є|має|мають|маєш|становить|становлять|складає|складають|складала|містить|містять|важить|важать|важив|важила|важ\p{L}*|приблизно|приблизна|приблизний|орієнтовно|загалом|разом|всього|усього|тут|там|їжа|їжі|їжу|все|усе|грамах|грам|г|порці\p{L}*|страв\p{L}*|блюд\p{L}*|тарілк\p{L}*|тарілц\p{L}*|вс\p{L}*|ус\p{L}*|ціл\p{L}*|яка|який|яку|якої|твоєї|вашої|моєї|is|are|of|the|a|an|in|on|per|each|this|that|whole|total|approx\p{L}*|about|portion|dish|plate|meal|serving|do|does|was|were|you|your|it|weigh\p{L}*|has|have|contain\p{L}*)$/iu;

function namesProduct(question: string): boolean {
  for (const m of question.matchAll(WEIGHT_THEN_WORD_RE)) {
    const next = m[1] ?? "";
    if (next && !GENERIC_WORD_RE.test(next)) return true;
  }
  return false;
}
/** Корінь слова для грубого зіставлення «гречки» ↔ «Гречка варена». */
function stem(word: string): string {
  const w = word.toLowerCase();
  return w.length > 4 ? w.slice(0, w.length - 1).slice(0, 5) : w;
}

function namesAnItem(question: string, itemNames: readonly string[]): boolean {
  const qStems = (question.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map(stem);
  for (const name of itemNames) {
    for (const w of name.toLowerCase().match(/\p{L}{4,}/gu) ?? []) {
      if (qStems.includes(stem(w))) return true;
    }
  }
  return false;
}

/** Питання про вагу чи розмір порції. */
export function isPortionWeightQuestion(question: string): boolean {
  return WEIGHT_QUESTION_RE.test(question) || PORTION_SIZE_RE.test(question);
}

/**
 * Питання про вагу ВСІЄЇ тарілки (підпис поля «Порція (г)»), а не однієї
 * позиції. «Розмір порції гречки» чи «скільки грамів котлети» — питання про
 * конкретний продукт: власне поле відповіді й пара в `qna`.
 */
function isWholePlateQuestion(
  question: string,
  itemsCount: number,
  itemNames: readonly string[],
): boolean {
  if (!isPortionWeightQuestion(question)) return false;
  if (itemsCount <= 1) return true;
  // Спершу: чи питання називає продукт. Ознаки «всієї тарілки» перевіряються
  // лише потім, і «на страві / в страві / у тарілці» ознакою не є (D2).
  if (namesAnItem(question, itemNames)) return false;
  if (namesProduct(question)) return false;
  if (WHOLE_PLATE_RE.test(question.replace(PLACE_PHRASE_RE, " "))) return true;
  // Питання про вагу без названого продукту на багатопозиційній тарілці —
  // це вага всієї тарілки («Яка приблизна вага?», «How many grams is the portion?»).
  return true;
}

export interface PhotoQuestionsSplit {
  /**
   * Питання моделі про вагу всієї страви — підпис числового поля порції.
   * `null`, коли модель про порцію не питала: тоді поле має власний підпис.
   */
  portionQuestion: string | null;
  /**
   * Решта питань — окремі текстові поля, у порядку моделі. Нічого не
   * відкидається: картка показує перші `MAX_PHOTO_QUESTIONS`, решту ховає під
   * «Ще N».
   */
  otherQuestions: string[];
}

/**
 * Розкладає питання моделі на «питання про порцію» (максимум одне) і решту.
 * Один помічник і для картки, і для перерахунку: обидва місця мусять бачити
 * той самий розклад, інакше відповідь потрапила б не до свого питання.
 *
 * @param itemsCount скільки позицій на тарілці. На одній позиції будь-яке
 *   питання про вагу — це вага страви; на кількох — лише те, що прямо
 *   говорить про страву, тарілку чи порцію без назви продукту.
 * @param itemNames назви позицій результату: питання, що називає одну з них,
 *   — звичайне уточнення про цю позицію.
 */
export function splitPhotoQuestions(
  questions: readonly unknown[] | null | undefined,
  itemsCount: number,
  itemNames: readonly string[] = [],
): PhotoQuestionsSplit {
  const all = Array.isArray(questions)
    ? questions.filter(
        (q): q is string => typeof q === "string" && q.trim() !== "",
      )
    : [];
  let portionQuestion: string | null = null;
  const otherQuestions: string[] = [];
  for (const q of all) {
    if (
      portionQuestion === null &&
      isWholePlateQuestion(q, itemsCount, itemNames)
    ) {
      portionQuestion = q;
      continue;
    }
    // Друге питання про вагу ВСІЄЇ страви — той самий дубль, що й був: поле
    // одне, тож і питання одне. Решта лишається окремими полями.
    if (isWholePlateQuestion(q, itemsCount, itemNames)) continue;
    otherQuestions.push(q);
  }
  return { portionQuestion, otherQuestions };
}
