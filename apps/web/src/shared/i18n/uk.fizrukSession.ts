/** @status Active */

/**
 * Фізрук: рядки сесії з рішення власника OD-28 (2026-11-18).
 *
 * - `duringWorkoutSettings` — Налаштування → Розділи → Фізрук → «Під час
 *   тренування», тумблер «Не гасити екран» (Фз-1).
 * - `finishConfirm` — підтвердження «Завершити зараз?» і 10 секунд на
 *   «Повернутись у сесію» (Фз-2).
 *
 * AI-CONTEXT: винесено з `uk.fizruk.ts`, бо той стоїть під `max-lines: 600`
 * (Hard Rule #18). Спредиться в `messages.fizruk` поруч із
 * `fizrukPageMessages`, тож виклики лишаються `messages.fizruk.<ключ>`.
 * Ключі верхнього рівня не повинні збігатися з ключами `uk.fizruk.ts`.
 */
import { fizrukExerciseNoteMessages } from "./uk.fizrukExerciseNote";
import { fizrukProgramWeekMessages } from "./uk.fizrukProgramWeek";
import { fizrukMeasureMessages } from "./uk.fizrukMeasure";
import { fizrukPlatesMessages } from "./uk.fizrukPlates";
import { fizrukSetTypeMessages } from "./uk.fizrukSetType";

export const fizrukSessionMessages = {
  // Тип виміру вправи (окремий файл каталогу, спека типу виміру): спред
  // тут, а не в `uk.ts`, бо той упирається в 600 рядків.
  ...fizrukMeasureMessages,
  // Прапорець «виконано» і тип підходу (спека
  // fizruk-set-done-flag-and-set-type), той самий прийом.
  ...fizrukSetTypeMessages,
  // Диски на штангу й розминкові підходи.
  ...fizrukPlatesMessages,
  // Тижні програми.
  ...fizrukProgramWeekMessages,
  // Постійна нотатка до вправи.
  ...fizrukExerciseNoteMessages,
  duringWorkoutSettings: {
    title: "Під час тренування",
    keepScreenOnLabel: "Не гасити екран",
    keepScreenOnDescription:
      "Екран не гасне, поки відкрита сесія. Батарея сідає швидше.",
    keepScreenOnUnsupported:
      "Браузер не тримає екран увімкненим. Вимкни автоблокування в налаштуваннях телефону.",
  },
  finishConfirm: {
    title: "Завершити зараз?",
    undoHint: "Після завершення ще {sec} секунд можна повернутись у сесію.",
    confirm: "Завершити",
    cancel: "Ще тренуюсь",
    minutes: "{n} хв",
    seconds: "{n} с",
    setOne: "підхід",
    setFew: "підходи",
    setMany: "підходів",
    undoLabel: "Повернутись у сесію",
  },
  /**
   * Число вправ минулого чи завершуваного тренування одним рядком (діалог
   * «Завершити зараз?», історія, «Останні»): «1 з 2 вправ», коли зроблено не
   * всі, як плитка «Вправ 1 з 2» підсумку (рішення 2026-11-18, 2026-11-19).
   * Іменник узгоджується із загальним числом у родовому: «з 1 вправи»,
   * «з 2 вправ», «з 21 вправи».
   */
  workoutItemsCount: {
    doneOf: "{done} з {total} {noun}",
    ofOne: "вправи",
    ofMany: "вправ",
  },
  /**
   * Правка підходів у підсумку завершеного тренування (Фз-2 (б), спека
   * `fizruk-edit-finished-workout.md`). Ті самі поля, що в сесії; час
   * завершення не змінюється.
   */
  editFinishedSets: {
    edit: "Виправити",
    editAria: "Виправити підходи: {name}",
    done: "Готово",
    addSet: "+ Підхід",
    setDeleted: "Підхід видалено",
    removeItem: "Видалити вправу",
    removeItemAria: "Видалити вправу: {name}",
    hint: "Числа тренування перерахуються, час завершення лишиться.",
    /** Рядок має значення, але без ✓: у підсумок не входить. */
    notCounted: "Не зараховано",
    count: "Зарахувати",
    countAria: "Зарахувати підхід {n}: {name}",
  },

  /**
   * Пачка D2 (аудит UI сесії 2026-11-29): діалог завершення, кардіо-поля,
   * кроки підходу, «Далі». Ключ окремий від `finishConfirm`, щоб не змішувати.
   */
  sessionExtra: {
    /** Діалог «Завершити зараз?»: підходи зі значеннями, але без ✓. */
    unmarked: {
      one: "{n} підхід без позначки не увійде в підсумок",
      few: "{n} підходи без позначки не увійдуть у підсумок",
      many: "{n} підходів без позначки не увійде в підсумок",
      markAll: "Позначити зробленими",
    },
    /** Порожнє тренування: основна дія в діалозі завершення. */
    nothingLoggedFinish: {
      hint: "У тренуванні нічого не записано. Видалити його з історії?",
      delete: "Видалити тренування",
      finishAnyway: "Все одно завершити",
    },
    cardio: {
      minutesAria: "Тривалість, хвилини",
      secondsAria: "Тривалість, секунди",
      kmAria: "Дистанція в кілометрах",
      minPlaceholder: "хв",
      secPlaceholder: "с",
      kmPlaceholder: "км",
    },
    restPresetSaves: "Обране з меню зберігається як типовий час цієї вправи",
    /** Панель кроків під активним рядком підходу (фіча F1, 2026-11-29). */
    steppers: {
      groupAria: "Швидка зміна підходу",
      weightGroupAria: "Вага",
      repsGroupAria: "Повтори",
      addReps: "Додати 1 повторення",
      subReps: "Відняти 1 повторення",
      add: "Додати",
      sub: "Відняти",
      /** Форми для `pluralUa` в `kilogramsPhrase`; дробове значення: родовий. */
      kilogramOne: "кілограм",
      kilogramFew: "кілограми",
      kilogramMany: "кілограмів",
      kilogramFraction: "кілограма",
    },
    /** Перехід до наступної вправи з дока сесії. */
    nextExercise: {
      label: "Далі:",
    },
  },
  /** Порядок і заміна вправи в списку сесії (F2). */
  sessionReorder: {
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
    freshOffer: "Свіжіша заміна:",
    freshOfferAction: "Замінити",
    freshOfferAria: "Замінити «{from}» на «{to}»",
    injuryReplaceWarning:
      "Ти позначив біль у цій групі. Вправу замінив, але навантажувати не раджу.",
  },
};
