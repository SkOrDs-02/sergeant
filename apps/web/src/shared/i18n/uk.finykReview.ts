/** @status Active */
export const finykReviewMessages = {
  balanceReview: {
    action: "Залишки різняться · Розібратися",
    title: "Звірка з Monobank",
    explanation:
      "Порівнюю залишок, який передав банк, із залишком після останньої операції в застосунку. Якщо вони різні, якась операція ще не дійшла.",
    hint: "Онови дані. Якщо різниця лишиться, натисни «Синхронізувати історію» в налаштуваннях Фініка.",
    snapshot: "Залишок від банку",
    lastTransaction: "Після останньої операції",
    refreshing: "Оновлюю…",
    error: "Не вдалося оновити звірку. Перевір дані ще раз.",
    matched: "Залишки збігаються",
    difference: "Різниця",
    refresh: "Оновити дані",
  },
  missingExchangeRates:
    "Капітал неповний. Не враховано валютні активи без курсу",
  comparisonLabels: { previous: "Було", current: "Зараз" },
  transactionReview: {
    clear: "Скинути перевірку",
    show: "Перевірити витрати без категорії",
  },
  networthSection: {
    title: "Динаміка капіталу",
    monthsSuffix: "міс.",
  },
} as const;
