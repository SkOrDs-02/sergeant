/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Копія рядка історії тренувань і плану шаблону (F3 і F5 аудиту Фізрука).
 * Окремий файл, бо `uk.fizruk.ts` упирається в 600 рядків (Hard Rule #18);
 * spread у `messages.fizruk` в `uk.ts`, тож ключі читаються як
 * `messages.fizruk.workoutHistoryRow.*` і `messages.fizruk.templatePlan.*`.
 */

export const fizrukHistoryMessages = {
  pastExamples: {
    activity:
      "Пробіжка на 30 хвилин. У журналі залишаться вид заняття і тривалість.",
    manual: "Жим лежачи, 3 підходи по 8 повторень.",
    quick:
      "20 відтискань. У журналі залишаться вправа, кількість повторень і дата. Серія не зміниться.",
  },
  historyDay: {
    noWorkouts: "За цей день тренувань немає.",
    previous: "Було",
    noSets: "Ще немає підходів у цьому дні програми",
    otherActions: "Інші дії",
    journal: "Журнал",
    measurementWeight: "Вага із замірів тіла",
    empty: "За цей день немає записів.",
    since: "від",
  },
  programPreview: {
    first: "Перше заняття",
    replace: "Активація замінить програму «{name}».",
  },
  /**
   * Рядок історії: назва, потім дата · тривалість · вправи · підходи. Назва
   * виводиться з тренування (`deriveWorkoutTitle`), тож два підписи потрібні
   * лише там, де назвати нічого.
   */
  workoutHistoryRow: {
    quickLogTitle: "Швидкий запис",
    fallbackTitle: "Тренування",
    durationMin: "хв",
    durationHour: "год",
    durationUnderMinute: "менше хвилини",
    setOne: "підхід",
    setFew: "підходи",
    setMany: "підходів",
    /** Темп кардіо: «5:30 хв/км». */
    paceUnit: "хв/км",
    /** Обʼєм «кг×повт» лишається контекстом, не досягненням (канон §2). */
    volumeContext: "{value} кг×повт",
    /** Цей тиждень зі стріком (канон §7), минулі з датою понеділка. */
    weekCurrent: "Цей тиждень · {n} з {target} тренувань",
    weekAboveTarget: "Цей тиждень · {count}",
    weekStreak: "Цей тиждень · для серії {n} з {target}",
    weekStreakMet: "Цей тиждень · для серії зараховано {n}",
    weekFrom: "Тиждень з {date}",
  },
  /**
   * План вправи шаблону виводиться з історії: шаблон його не зберігає, тож
   * підпис каже, звідки числа.
   */
  /** Картка збереженого шаблону. */
  templateCard: {
    start: "Почати",
    supersetOne: "суперсет",
    supersetFew: "суперсети",
    supersetMany: "суперсетів",
  },
  templatePlan: {
    caption: "План з останнього виконання",
    listAria: "Вправи шаблону",
  },
};
