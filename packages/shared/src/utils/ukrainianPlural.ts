// Українська плюралізація — три форми за правилами CLDR.
//
// Приклад: день/дні/днів, година/години/годин.
//   one (n mod 10 == 1, n mod 100 != 11) → "день"
//   few (n mod 10 in 2..4, n mod 100 not in 12..14) → "дні"
//   many (все інше, вкл. 0) → "днів"
//
// Категорію рахує Intl.PluralRules("uk") (стандартна реалізація CLDR);
// саму форму слова (one/few/many) підставляє виклик — Intl не знає слів.

export type UaPluralForms = {
  one: string;
  few: string;
  many: string;
};

const UA_PLURAL_RULES = new Intl.PluralRules("uk");

export function pluralUa(n: number, forms: UaPluralForms): string {
  const category = UA_PLURAL_RULES.select(Math.abs(Math.trunc(n)));
  if (category === "one") return forms.one;
  if (category === "few") return forms.few;
  return forms.many;
}

const DAYS_FORMS: UaPluralForms = { one: "день", few: "дні", many: "днів" };

export function pluralDays(n: number): string {
  return pluralUa(n, DAYS_FORMS);
}

const WEEKS_FORMS: UaPluralForms = {
  one: "тиждень",
  few: "тижні",
  many: "тижнів",
};

export function pluralWeeks(n: number): string {
  return pluralUa(n, WEEKS_FORMS);
}

const SETS_FORMS: UaPluralForms = { one: "сет", few: "сети", many: "сетів" };

export function pluralSets(n: number): string {
  return pluralUa(n, SETS_FORMS);
}

const TIMES_FORMS: UaPluralForms = { one: "раз", few: "рази", many: "разів" };

export function pluralTimes(n: number): string {
  return pluralUa(n, TIMES_FORMS);
}

const EXERCISES_FORMS: UaPluralForms = {
  one: "вправа",
  few: "вправи",
  many: "вправ",
};

export function pluralExercises(n: number): string {
  return pluralUa(n, EXERCISES_FORMS);
}

const HABITS_FORMS: UaPluralForms = {
  one: "звичка",
  few: "звички",
  many: "звичок",
};

export function pluralHabits(n: number): string {
  return pluralUa(n, HABITS_FORMS);
}

const SECONDS_FORMS: UaPluralForms = {
  one: "секунду",
  few: "секунди",
  many: "секунд",
};

/** Іменник у формі, придатній для «через N ___» (rate-limit retry copy). */
export function pluralSeconds(n: number): string {
  return pluralUa(n, SECONDS_FORMS);
}

const MINUTES_FORMS: UaPluralForms = {
  one: "хвилину",
  few: "хвилини",
  many: "хвилин",
};

/** Іменник у формі, придатній для «через N ___» (rate-limit retry copy). */
export function pluralMinutes(n: number): string {
  return pluralUa(n, MINUTES_FORMS);
}

/**
 * Час очікування для «Спробуй через ___»: менше 60 с секундами, від 60 с
 * хвилинами, округленими вгору (45 с → «45 секунд», 60 с → «1 хвилину»,
 * 61 с → «2 хвилини», 890 с → «15 хвилин»).
 * Вгору, бо округлення вниз пообіцяло б меншу паузу, ніж дає `Retry-After`,
 * і повтор у названий момент знову впирався б у 429.
 */
export function formatRetryWait(seconds: number): string {
  const sec = Math.max(1, Math.ceil(seconds));
  if (sec < 60) return `${sec} ${pluralSeconds(sec)}`;
  const min = Math.ceil(sec / 60);
  return `${min} ${pluralMinutes(min)}`;
}
