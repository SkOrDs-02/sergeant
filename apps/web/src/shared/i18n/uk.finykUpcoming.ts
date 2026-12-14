/** @status Active */

/**
 * Шторка рядка підписки в «Найближчих платежах» (спека
 * `docs/work/specs/finyk-subscription-charge-matching.md`). «Сплачено» тут
 * означає «ось ця операція», ручної позначки без операції немає. Окремим
 * файлом, бо `uk.finyk.ts` на межі `max-lines`; споживачі імпортують напряму.
 */
export const finykUpcomingMessages = {
  paidHint: "схоже, вже сплачено",
  rowActionsAria: "Дії з платежем {name}",
  nextCharge: "Наступне списання",
  candidatesTitle: "Яка з цих операцій це оплата?",
  candidateLikely: "Схоже на це",
  noCandidates:
    "Схожої операції за останній місяць не бачу. Щойно Моно її підтягне, вона зʼявиться тут.",
  rememberKeyword: "Запамʼятати «{token}», щоб далі зіставлялось саме",
  linkedToast: "Привʼязав оплату до «{name}»",
  editSubscription: "Редагувати",
  deleteSubscription: "Видалити",
  deletedToast: "Видалено підписку «{name}»",
} as const;
