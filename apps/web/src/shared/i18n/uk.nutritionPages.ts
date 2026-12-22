/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Підписи сторінок Їжі після спрощення екранів (2026-12). Окремим файлом,
 * бо `uk.nutrition.ts` уперся в ліміт рядків.
 */
export const nutritionPagesMessages = {
  /** «Комора»: кількість, місце, пошук, продукти рядками. */
  pantry: {
    one: "продукт",
    few: "продукти",
    many: "продуктів",
    of: "з",
    search: "Пошук у коморі",
    searchOpen: "Шукати в коморі",
    searchClose: "Закрити пошук",
    searchEmpty: "Такого продукту в коморі немає",
    managePlaces: "Керувати місцями…",
    remove: "Прибрати з комори",
  },
} as const;
