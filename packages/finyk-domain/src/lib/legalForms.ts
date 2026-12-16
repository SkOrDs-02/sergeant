/**
 * Last validated: 2026-12-16
 * Status: Active
 *
 * Правові форми, після яких стоїть назва бізнесу, а не імʼя людини. Власник
 * (#10): назви крамниць ідуть як є, і ФОП свого імені не втрачає.
 *
 * Один перелік на два місця: маскування сторони переказу перед моделлю
 * (`apps/server/src/lib/llmRedaction.ts`) і відбір надходжень від компаній
 * для кроку 5 каскаду (`merchantModelCategory.ts`).
 */
export const LEGAL_FORMS: ReadonlySet<string> = new Set([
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

/**
 * Чи перше слово назви це правова форма («ТОВ Сільпо» → так). Слово
 * закінчується на першій не-літері, тож «ТОВ"Сільпо"» і «ТОВ«Сільпо»» теж
 * так.
 */
export function startsWithLegalForm(name: string): boolean {
  const first = /^\p{L}+/u.exec(name.trim())?.[0] ?? "";
  return LEGAL_FORMS.has(first.toLocaleLowerCase("uk"));
}
