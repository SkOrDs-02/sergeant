/** @status Active */
export const finykReviewMessages = {
  balanceReview: {
    action: "Залишки різняться · Розібратися",
    title: "Звірка з Monobank",
    explanation:
      "У звірці банківські залишки до застосування твоїх фільтрів. Операції в обробці не враховані.",
    snapshot: "Знімок рахунку",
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
