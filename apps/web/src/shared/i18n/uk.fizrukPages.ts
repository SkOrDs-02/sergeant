/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Підписи сторінок Фізрука після спрощення екранів (2026-12).
 */
export const fizrukPagesMessages = {
  /** Довідники: назва стоїть у шапці, тож сторінка її не повторює. */
  references: {
    catalog: "Вправи",
    templates: "Шаблони",
    history: "Історія",
    newTemplate: "+ Новий",
    ownExercise: "+ Своя",
    templateHint: "Вага, підходи й редагування відкриваються тапом по назві.",
    editTemplate: "Змінити",
    deleteTemplate: "Видалити",
    equipment: "Обладнання",
    equipmentReset: "Скинути",
  },
  /** «Тренування»: план дня, останні записи, довідники рядками. */
  workouts: {
    planned: "У плані",
    minutes: "близько {n} хв",
    start: "Почати тренування",
    noPlan: "Без плану",
    recent: "Останні",
    all: "Усі",
    more: "та ще",
    references: "Довідники",
    catalog: "Вправи",
    calendar: "Календар тренувань",
  },
  /** «Прогрес»: таблиця підходів, рекорди рядками, вага зі спарклайном. */
  progress: {
    weekSets: "Підходи за тиждень",
    weekEmpty: "Цього тижня підходів ще немає",
    weekFrom: "тиждень від",
    allMuscles: "Усі {n} мʼязів",
    collapse: "Згорнути",
    records: "Рекорди",
    otherRecords: "Час і дистанція",
    allRecords: "Усі {n}",
    oneRep: "на один повтор близько {n} кг",
    reference: "орієнтир зараз, рекорд {n} кг",
    trends: "Динаміка",
    since: "від",
    noChange: "без змін від",
    fat: "Жир",
    wellbeing: "Самопочуття",
    wellbeingCaption: "Енергія й настрій на тренуваннях",
    volume: "Тижневий обʼєм",
    volumeCaption: "Вага, помножена на повтори, по днях",
    lastMeasurement: "Останній",
  },
  /** «Моє тіло»: запис дня першим, далі відновлення, біль, динаміка. */
  body: {
    title: "Моє тіло",
    today: "Як ти сьогодні",
    weight: "Вага",
    weightField: "Вага (кг)",
    sleep: "Сон",
    sleepField: "Сон (год)",
    energy: "Енергія",
    energyLow: "без сил",
    energyHigh: "повно сил",
    moodLow: "кепський",
    moodHigh: "чудовий",
    addNote: "Додати нотатку",
    submit: "Записати",
    submitted: "Записано",
    recovery: "Відновлення",
    recoverySlower: "Мало сну чи низька енергія: відновлення повільніше.",
    recoveryMuchSlower:
      "Поганий сон чи дуже низька енергія: відновлення значно повільніше.",
    showOnBody: "Показати на тілі",
    pain: "Щось болить?",
    painCaption: "Позначене не пропонуватиму в тренуваннях",
    painMarked: "Позначено:",
    trends: "Динаміка",
    entryOne: "запис",
    entryFew: "записи",
    entryMany: "записів",
  },
  /** «Програми»: питання, фільтри, рядки за кількістю днів. */
  programs: {
    question: "Скільки днів на тиждень готовий тренуватись?",
    filterDays: "Днів",
    filterPlace: "Місце",
    filterLevel: "Рівень",
    dayOne: "день на тиждень",
    dayFew: "дні на тиждень",
    dayMany: "днів на тиждень",
    beginner: "для початку",
    intermediate: "середній рівень",
    empty: "Під такі умови програми немає",
    reset: "Скинути фільтри",
  },
  /** «Заміри»: останні значення з різницею, історія одного обхвату. */
  measurements: {
    title: "Заміри",
    add: "Додати замір",
    now: "Зараз",
    since: "різниця від",
    history: "Історія",
    historyField: "Що показати в історії",
  },
} as const;
