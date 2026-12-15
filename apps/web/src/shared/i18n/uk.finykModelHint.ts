/** @status Active */

/**
 * Фінік: підказка моделі категорій у «Деталях операції» (крок 5 каскаду,
 * спека `docs/work/specs/finyk-smart-categorization.md`, етап 2). Від 0,8
 * категорія моделі стоїть сама (`autoNote`), нижче лише пропонується.
 * `{category}` підставляє виклик.
 *
 * AI-CONTEXT: окремий файл, бо `uk.finyk.ts` уже за межею `max-lines`.
 * Спредиться в `messages.finyk`; ключ верхнього рівня (`merchantModelHint`)
 * не повинен збігатися з ключами `uk.finyk.ts`.
 */
export const finykModelHintMessages = {
  merchantModelHint: {
    autoNote:
      "Категорію Сержант підібрав за назвою продавця. Не так? Обери іншу вище.",
    suggestion: "Схоже на «{category}»",
    accept: "Поставити «{category}»",
    acceptShort: "Поставити",
    /** Хрестик: ховає підказку для мерчанта, категорію не міняє. */
    dismiss: "Не те, більше не пропонувати для цього продавця",
  },
} as const;
