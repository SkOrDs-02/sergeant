/** @status Active */

/**
 * Копія вкладень у HubChat (спека `docs/work/specs/hubchat-attachments.md`).
 * Окремим файлом, як `uk.hubChatStream.ts`: `uk.ts` на межі `max-lines`.
 */
export const hubChatAttachmentsMessages = {
  attach: "Додати фото",
  remove: "Прибрати файл",
  selectedFiles: "Вибрані файли",
  tooMany:
    "Забагато за раз. Надішли до 10 файлів, решту наступним повідомленням.",
  tooBig: "Файл завеликий. Обери скрін до 5 МБ або надішли файли частинами.",
  batchTooBig: "Разом файли завеликі. Надішли їх частинами, до 20 МБ за раз.",
  notImage: "Поки що приймаю лише фото й скріни: JPEG, PNG або WebP.",
  unreadable: "Не вдалося прочитати файл. Спробуй інший скрін.",
  disabled:
    "Вкладення тимчасово недоступні. Спробуй пізніше або напиши текстом.",
  recognizing: "Розпізнаю файли",
  nothingFound: "У файлах не знайшов нічого, що можна записати.",
  noticeText:
    "Щоб прочитати скріни й фото, я відправляю їх на розпізнавання до зовнішнього сервісу ШІ. Їде весь кадр: якщо на скріні видно переписку, баланс чи адресу, обріж їх перед відправкою.",
  review: "Переглянути",
  save: "Записати",
  dismiss: "Не записувати",
  saved: "Записано",
  dismissed: "Не записано",
  saveFailed: "Не вдалося записати. Спробуй ще раз.",
  reviewFirst: "Є що перевірити: спершу переглянь.",
  writerMissing:
    "Записати такий файл я ще не вмію. Переглянути можна вже зараз.",
  quotaExceeded: "Ліміт розпізнавань цього типу на тиждень вичерпано.",
  upgrade: "Більше розпізнавань",
  checksWarning: (n: number) =>
    n === 1 ? "1 підсумок не зійшовся" : `Підсумків не зійшлось: ${n}`,
  reviewTitle: "Перевір перед записом",
  close: "Закрити",
  exercisesToCheck: (n: number) =>
    n === 1 ? "1 вправу перевір" : `Вправ перевірити: ${n}`,
  effortUnread: "Важкість підходів не прочитав, постав її в аркуші",
  duplicate: (day: string) => `За ${day} уже є тренування з цими вправами.`,
  mergeExisting: "Доповнити наявне",
  saveSeparate: "Записати окремо",
  dateLabel: "Дата",
  startLabel: "Початок",
  exerciseLabel: (name: string) => `Вправа для «${name}»`,
  createExercise: (name: string) => `Створити нову: ${name}`,
  checkExercise: "Перевір вправу",
  effortLabel: (n: number) => `Важкість підходу ${n}`,
  effortNone: "Без позначки",
  effortWarmup: "Розминка",
  rpe: (n: number) => `RPE ${n}`,
} as const;
