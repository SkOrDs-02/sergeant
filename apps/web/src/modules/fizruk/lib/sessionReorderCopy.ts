/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Тексти порядку й заміни вправи в списку сесії (F2). Окремий файл, бо
 * `shared/i18n/uk.fizruk.ts` тримає інший виконавець.
 */
export const sessionReorderCopy = {
  rowMenu: "Ще дії з вправою",
  moveUp: "Перемістити вище",
  moveDown: "Перемістити нижче",
  replace: "Замінити вправу",
  replaceLockedHint: "Є зараховані підходи: додай нову вправу",
  replaceSheetTitle: "Замінити вправу",
  cancel: "Скасувати",
  groupEdgeHint: "Вправа в суперсеті: спершу розпусти групу",
  replaceSheetHint: "Схожі за мʼязами. Позиція й суперсет збережуться.",
  replaceEmptyTitle: "Схожих вправ не знайшов",
  replaceEmptyBody: "Обери іншу з каталогу.",
  pickFromCatalog: "Обрати з каталогу",
  doneBefore: "Є в історії тренувань",
  position: "позиція",
  of: "з",
  replacedToast: "Вправу замінено",
  injuryReplaceWarning:
    "Ти позначив біль у цій групі. Вправу замінив, але навантажувати не раджу.",
} as const;
