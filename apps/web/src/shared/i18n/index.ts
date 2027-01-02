/**
 * i18n entry-point — locale resolver + canonical exports.
 *
 * Initiative 0010 EN-locale foundation. `uk.ts` стає baseline (всі 76
 * existing consumers продовжують `import { messages } from "@shared/i18n/uk"`
 * без змін). Нові surfaces, які хочуть lang-switching, імпортують
 * `getMessages(lang)` звідси.
 *
 * Merge contract: shallow per top-level group. Якщо `en.ts` має
 * `paywall: {...}` — він повністю замінює `uk.paywall`. Якщо `en.ts` не
 * має, скажімо, `auth: {...}` — EN-resolver повертає UK `auth` без змін.
 * Це навмисно: змушує "translate the whole group or don't touch it"
 * дисципліну, не залишаючи half-translated keys у виходному JSX-і.
 *
 * Чому НЕ deep merge: deep-merge може створити Frankenstein-object
 * (`paywall.title` EN + `paywall.description` UK), що буде гірше за чисту
 * UA-mode для всього group. Shallow merge — explicit choice між languages
 * на рівні surface-area.
 *
 * Type-safety: `getMessages()` повертає тип `typeof uk` (precise literal
 * shape з `as const`), той самий що direct `import { messages } from "./uk"`.
 * Consumers платять нуль type cost за multi-locale — autocompletion і
 * `.paywall["foo"].title` narrowing працюють як зараз. EN values — runtime
 * overrides of same structural shape; cast у `getMessages` is safe бо
 * `en.ts` typed as `Partial<MessageCatalog>` що гарантує shape compatibility.
 */

import { messages as uk } from "./uk";
import { messagesEn } from "./en";

/** Canonical narrow type — the precise literal shape of the uk catalog. */
export type LocalizedMessages = typeof uk;

export type Locale = "uk" | "en";
export const SUPPORTED_LOCALES: ReadonlyArray<Locale> = ["uk", "en"];
export const DEFAULT_LOCALE: Locale = "uk";

/**
 * Re-export uk default `messages` так само як раніше. Existing 76
 * consumers продовжують працювати без змін.
 */
export { messages, type MessageCatalog } from "./uk";

/**
 * Re-export en partial для прямого read у тестах/dev-tools.
 */
export { messagesEn } from "./en";

/**
 * Resolve full message catalog for a given locale.
 *
 * - `lang='uk'` (default): returns canonical `uk` без копіювання.
 * - `lang='en'`: shallow merges `messagesEn` поверх `uk`. Top-level groups
 *   that EN translates entirely replace their UK twin; absent groups fall
 *   through.
 *
 * Returned object is **frozen** to prevent accidental mutation by
 * downstream code (caching pattern matches `Object.freeze(ANALYTICS_EVENTS)`
 * у `packages/shared/src/lib/analyticsEvents.ts`).
 */
export function getMessages(lang: Locale): LocalizedMessages {
  if (lang === "uk") return uk;
  // Shallow merge: each top-level key in `messagesEn` fully replaces UK;
  // absent groups inherit from UK. Cast is safe: `messagesEn` типізовано
  // структурним дзеркалом `typeof uk` (Partial лише на верхньому рівні),
  // тож оголошена EN-група ГАРАНТОВАНО має повний набір листових ключів —
  // компілятор не пропустить stub. Double-cast лише повертає literal-тип
  // після Object.freeze (widened string vs literal values).
  // eslint-disable-next-line sergeant-design/no-strict-bypass
  return Object.freeze({
    ...uk,
    ...messagesEn,
  }) as unknown as LocalizedMessages;
}

/**
 * Parse a free-form locale string to a supported `Locale`. Used by query-
 * param / localStorage reading. Returns `DEFAULT_LOCALE` for invalid input
 * — never throws.
 *
 * Recognizes:
 * - exact `"uk"` / `"en"` (case-insensitive)
 * - common BCP-47 prefixes: `en-US`, `en-GB`, `uk-UA`
 * - everything else → `DEFAULT_LOCALE`
 */
export function parseLocale(raw: string | null | undefined): Locale {
  return parseSupportedLocale(raw) ?? DEFAULT_LOCALE;
}

/** Розрізняє явний вибір підтримуваної мови та відсутність вибору. */
export function parseSupportedLocale(
  raw: string | null | undefined,
): Locale | null {
  const normalized = raw?.toLowerCase().split("-")[0];
  return SUPPORTED_LOCALES.find((locale) => locale === normalized) ?? null;
}
