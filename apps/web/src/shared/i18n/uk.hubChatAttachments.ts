/** @status Active */
import { formatNumberUk } from "@sergeant/shared";

/** Слово до оцінки RPE; краї як `rpeLowAnchor` / `rpeHighAnchor` в `uk.fizruk.ts`. */
function rpeWord(n: number): string {
  if (n >= 10) return "Межа";
  if (n >= 9) return "Дуже важко";
  if (n >= 8) return "Важко";
  if (n >= 7) return "Помірно";
  if (n >= 5) return "Легко";
  return "Дуже легко";
}

/**
 * Копія вкладень у HubChat (спека `docs/work/specs/hubchat-attachments.md`).
 * Окремим файлом, як `uk.hubChatStream.ts`: `uk.ts` на межі `max-lines`.
 */
export const hubChatAttachmentsMessages = {
  attach: "Додати фото, PDF чи таблицю",
  remove: "Прибрати файл",
  selectedFiles: "Вибрані файли",
  tooMany:
    "Забагато за раз. Надішли до 10 файлів, решту наступним повідомленням.",
  tooBig:
    "Файл завеликий. Обери скрін чи PDF до 5 МБ або надішли файли частинами.",
  batchTooBig: "Разом файли завеликі. Надішли їх частинами, до 20 МБ за раз.",
  notImage:
    "Приймаю фото, скріни, PDF і таблиці: JPEG, PNG, WebP, PDF, CSV або XLSX.",
  pdfTooManyPages: "PDF задовгий. Надішли до 10 сторінок або розділи файл.",
  pdfUnreadable:
    "Не вдалося прочитати PDF. Якщо він захищений паролем, зніми захист або надішли скрін.",
  unreadable: "Не вдалося прочитати файл. Спробуй інший скрін.",
  disabled:
    "Вкладення тимчасово недоступні. Спробуй пізніше або напиши текстом.",
  networkFailed:
    "Не вдалося надіслати файли: звʼязок із сервером обірвався. Вони лишились біля поля вводу, надішли ще раз.",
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
  pendingTitle: "Чекає твого підтвердження",
  pendingConfirm: "Підтвердити",
  pendingDismiss: "Не треба",
  pendingDismissed: "Не виконано",
  pendingExpired:
    "Це прохання було не сьогодні, тож я його не виконав. Якщо ще треба, напиши знову.",
  pendingUndoChanged:
    "Після цього прохання були інші дії, тож скасовувати вже нічого. Напиши, що саме скасувати.",
  reviewTitle: "Перевір перед записом",
  close: "Закрити",
  exercisesToCheck: (n: number) =>
    n === 1 ? "1 вправу перевір" : `Вправ перевірити: ${n}`,
  effortUnread: "Важкість підходів не прочитав, постав її в аркуші",
  duplicate: (day: string) => `За ${day} уже є тренування з цими вправами.`,
  duplicateLogged: (day: string) => `Це тренування за ${day} уже внесено.`,
  duplicateOtherSets: (day: string) =>
    `За ${day} уже є тренування з цими вправами, але підходи інші.`,
  duplicateOtherDay: (day: string) =>
    `Дати у файлі немає, а таке саме тренування вже є за ${day}.`,
  mergeExisting: "Доповнити наявне",
  saveSeparate: "Записати окремо",
  dateLabel: "Дата",
  startLabel: "Початок",
  exerciseLabel: (name: string) => `Вправа для «${name}»`,
  createExercise: (name: string) => `Створити нову: ${name}`,
  checkExercise: "Перевір вправу",
  pickerTitle: "Обери вправу",
  pickerSource: (name: string) => `У файлі: ${name}`,
  pickerSearch: "Пошук вправи",
  pickerSearchClear: "Очистити пошук",
  pickerSimilar: "Схожі за назвою",
  pickerAll: "Усі вправи",
  pickerEmpty: "Такої вправи не знайшов. Зміни запит або створи нову.",
  effortLabel: (n: number) => `Важкість підходу ${n}`,
  effortNone: "Без позначки",
  effortWarmup: "Розминка",
  rpe: (n: number) => `${rpeWord(n)} (RPE ${formatNumberUk(n)})`,
  receiptExists: "Цей чек уже був у Фініку, вдруге не записав.",
  receiptSaved: "Записав чек у Фінік.",
  receiptNoTotal: "На чеку не видно суми: впиши її в «Переглянути».",
  notFood: "На фото не їжа, записувати нічого.",
  mealEmpty:
    "Не вийшло оцінити калорії. Запиши страву через Харчування вручну.",
  itemsToCheck: (n: number) =>
    n === 1 ? "1 позицію розпізнав непевно" : `Непевних позицій: ${n}`,
  mealTypeLabel: "Прийом",
  mealSaved: (meal: string) => `Записав у журнал: ${meal}.`,
  planEmpty: "У плані не знайшов жодного пункту, записувати нічого.",
  trainingPlanSaved: (n: number) =>
    n === 1
      ? "Записав план як шаблон у Фізрук."
      : `Записав план у Фізрук: шаблонів ${n}, по одному на день.`,
  replacesDayPlan: "Запис замінить поточний план харчування на день.",
  replacesWeekPlan: "Запис замінить поточний план харчування на тиждень.",
  dayPlanSaved: "Записав раціон як план на день у Харчування.",
  weekPlanSaved: "Записав раціон як план на тиждень у Харчування.",
  tableTooBig: "Таблиця завелика. Надішли файл до 5 МБ.",
  tableTooManyRows:
    "У таблиці забагато рядків. Надішли до 20 000 рядків або розділи файл.",
  tableLegacyXls: "Старий формат .xls не читаю. Збережи як .xlsx чи .csv.",
  tableUnreadable: "Не вдалося прочитати таблицю. Спробуй зберегти як CSV.",
  tableNotWorkouts:
    "У таблиці не знайшов журналу тренувань. Тут потрібні дата, вправа й підходи.",
  tableEmpty: "У таблиці не знайшов жодного підходу з датою і вправою.",
  tableTooManyWorkouts: (n: number) =>
    `У таблиці ${n} тренувань, за раз беру до 200. Розділи файл за роками чи місяцями.`,
  tableSummary: (workouts: number, sets: number) =>
    `Тренувань: ${workouts}, підходів: ${sets}`,
  tableDuplicates: (n: number) =>
    n === 1
      ? "За 1 день тренування вже є, його пропущу."
      : `За ${n} днів тренування вже є, їх пропущу.`,
  tableSkippedRows: (n: number) =>
    n === 1
      ? "1 рядок без дати чи вправи пропустив."
      : `Пропустив рядків без дати чи вправи: ${n}.`,
  tableSaved: (written: number, duplicates: number) =>
    duplicates > 0
      ? `Записав у Фізрук тренувань: ${written}. Пропустив дні, де тренування вже було: ${duplicates}.`
      : `Записав у Фізрук тренувань: ${written}.`,
  weightUnitLabel: "Вага в таблиці",
  weightKg: "Кілограми",
  weightLb: "Фунти",
  tableExercisesTitle: "Вправи з таблиці",
  tableExerciseUses: (n: number) => `тренувань: ${n}`,
} as const;
