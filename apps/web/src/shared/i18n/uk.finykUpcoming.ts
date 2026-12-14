/** @status Active */

/**
 * Шторка рядка підписки в «Найближчих платежах» (спека
 * `docs/work/specs/finyk-subscription-charge-matching.md`). «Сплачено» тут
 * означає «ось ця операція», ручної позначки без операції немає. Окремим
 * файлом, бо `uk.finyk.ts` на межі `max-lines`; споживачі імпортують напряму.
 */
export const finykUpcomingMessages = {
  paidHint: "схоже, вже сплачено",
  nextCharge: "Наступне списання",
  candidatesTitle: "Схожі списання за місяць",
  candidateLikely: "Схоже на це",
  noCandidates:
    "Схожої операції за останній місяць не бачу. Щойно Моно її підтягне, вона зʼявиться тут.",
  rememberKeyword: "Запамʼятати «{token}» для наступних списань",
  rememberKeywordAny:
    "Запамʼятати слово з назви операції для наступних списань",
  linkedToast: "Привʼязав оплату до «{name}»",
  editSubscription: "Редагувати",
  deleteSubscription: "Видалити",
  deletedToast: "Видалено підписку «{name}»",
} as const;
