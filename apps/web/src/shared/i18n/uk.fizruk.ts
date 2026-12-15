/**
 * Last validated: 2026-06-15
 * Status: Active
 *
 * Fizruk per-page UA message-каталог, винесений з `uk.ts` заради
 * module-size discipline (Hard Rule #18, `max-lines: 600`). Spread у
 * `messages.fizruk` всередині `uk.ts`, тож call-site-и й далі звертаються
 * через `messages.fizruk.<page>.<key>`. Конвенції додавання ключів —
 * див. шапку `uk.ts` та `docs/design/i18n/readiness.md`.
 */

export const fizrukPageMessages = {
  recoveryWarnings: {
    injury: "Позначено біль: не раджу навантажувати",
    recovering: "Мʼязи ще відновлюються",
  },
  disclosure: { show: "Показати", hide: "Сховати" },
  restSettingsHint: "Обраний час відпочинку діє для вправ цього типу.",
  hero: {
    start: "Почати",
    activeLabel: "Тренування триває",
    openSession: "Сесія відкрита",
    recovery: "Стан відновлення",
    noPlan: "На сьогодні нічого не заплановано",
    noHistory: "Історії тренувань ще немає",
    openPlan: "Відкрити план",
    chooseTemplate: "Обрати шаблон",
    createTemplate: "Створити шаблон",
    startWorkout: "Почати тренування",
    programs: "До програм",
    /** День без сесії активної програми (П-11, рішення власника 2026-11-18). */
    restToday: "Сьогодні відпочинок",
    /** Сесію програми сьогодні вже закрито повноцінним тренуванням (П-10). */
    programDoneToday: "Сесію програми сьогодні закрито",
    nextPrefix: "Наступна:",
    startNow: "Почати зараз",
    /**
     * Відносний день у мета-рядку героя. Стоїть лише після роздільника «·»,
     * тож з малої літери: велика тільки на початку рядка (зйомка 2026-11-18).
     */
    daysAwayToday: "сьогодні",
    daysAwayTomorrow: "завтра",
    daysAwayIn: "за {n} {days}",
  },
  startWorkoutFab: "Почати тренування",
  resumeWorkoutFab: "Продовжити тренування",
  // Only one unfinished workout may exist, so every start path funnels
  // through this prompt. Shared by the Workouts dialogs and the program
  // start flow in the module shell — same wording in both, one source.
  /**
   * «Записати проведене» — усе, що вже відбулось: заняття за часом, вправи
   * по підходах, швидкий запис. Копія свідомо не каже «почати»: тут лише
   * записують. Без «заняття» з 2026-09-16, бо форма тепер тримає й
   * швидкий запис однієї вправи. Обґрунтування — докблок `LogPastWorkoutSheet`.
   */
  logPast: {
    cta: "Записати проведене",
    title: "Записати заняття",
    date: "Дата",
    start: "Початок",
    end: "Завершення",
    /** Короткий шлях: заняття з каталогу плюс тривалість. */
    activity: "Заняття",
    /**
     * Два режими запису показані перемикачем, а не пунктом «Без заняття» у
     * селекті: людина має бачити до «Записати», куди потрапить.
     */
    modeLabel: "Як записати",
    modeActivity: "Заняття й час",
    modeManual: "Вправи по підходах",
    /** Короткі підписи сегментів перемикача: у один рядок на 360 px; повні лишаються в aria-label. */
    modeActivityShort: "Заняття",
    modeManualShort: "По підходах",
    modeQuickShort: "Швидкий",
    /** Третій режим — поля з `quickLog` нижче (рішення власника 2026-09-16). */
    modeQuick: "Швидкий запис",
    activityNew: "+ Своє заняття",
    /** Вкладений аркуш вибору: ~55 позицій, без пошуку їх гортали. */
    pickerTitle: "Обери заняття",
    pickerSearch: "Пошук (біг, йога, силове)",
    pickerEmpty:
      "Нічого не знайшов. Спробуй інше слово або додай своє заняття.",
    newActivityName: "Назва заняття",
    newActivityNamePlaceholder: "Назва активності",
    newActivityCategory: "Категорія",
    newActivityEffort: "Наскільки важке",
    newActivityEffortHint:
      "Від цього залежить оцінка ккал. Спокійне – як швидка ходьба, помірне – як силове, інтенсивне – як біг.",
    newActivitySave: "Зберегти заняття",
    activityNoneHint: "Відкриється журнал: додаси вправи, підходи й вагу.",
    duration: "Тривалість",
    durationUnit: "хв",
    zone: "Що навантажив",
    intensity: "Інтенсивність",
    weight: "Твоя вага, кг",
    weightHint: "Без ваги ккал не порахувати. Запис збережеться й без неї.",
    /**
     * Межі ті самі, що `WEIGHT_KG_RANGE` у `core/profile/biometrics.ts`
     * (data-62): поле пише в журнал тіла, тож неможлива вага не проходить.
     */
    weightRangeError: "Вага має бути від 20 до 400 кг",
    kcalPreview: "Приблизно",
    kcalUnit: "ккал",
    /** Підпис зʼявляється лише коли кінець переповз за північ. */
    crossesMidnight: "Завершення: наступного дня.",
    /**
     * Кінець ще не настав. Найчастіше це не помилка дати, а сесія через
     * північ на сьогоднішній даті — тому підпис пояснює, що саме не так,
     * а не просто «недійсний час».
     */
    inFuture: "Завершення ще не настало. Постав час, що вже минув.",
    /**
     * Перенос через північ дав би 12+ годин. Кажемо про причину («раніше за
     * початок»), а не про наслідок, і одразу лишаємо двері відчиненими для
     * справжньої нічної сесії.
     */
    implausiblyLong:
      "Завершення раніше за початок. Якщо це не нічна сесія, виправ час.",
    submit: "Записати",
  },
  /**
   * Швидкий запис — «+20 відтискань» як справжній `Workout`
   * (`components/workouts/QuickLogForm.tsx`, рішення власника 2026-09-15).
   * Замінив лічильник «Легка активність» на Прогресі, який жив окремим
   * островом поза стріком, відновленням і журналом. З 2026-09-16 — режим
   * форми «Записати проведене» (`logPast.modeQuick`), не окремий аркуш.
   */
  quickLog: {
    description:
      "Одна вправа, одне число. Серію не рухає, але в журналі й на дні видно.",
    exercise: "Вправа",
    reps: "Повторень",
    repsPresetsLabel: "Швидкі значення",
    kcalPreview: "Приблизно",
    kcalUnit: "ккал",
    submit: "Записати",
    /** `{n}` — число повторень, `{exercise}` — назва вправи. */
    savedToast: "Записано: {n} · {exercise}",
    invalidReps: "Введи число від 1 до 1000.",
  },
  /** Рядок шаблону на Огляді: старт — явна дія, а не тап по всьому рядку. */
  dashboardTemplateStart: {
    label: "Почати",
    aria: "Почати тренування за шаблоном «{name}»",
    title: "Шаблони",
    recent: "Нещодавно використані",
    latest: "Останні шаблони",
    noExercises: "Немає вправ у каталозі",
  },
  /** Секція шаблонів: одна дія — одна назва з сесією (`session.ungroup`). */
  templateSection: {
    ungroup: "Розпустити групу",
    nothingFound: "Нічого не знайшов",
  },
  /** Картка рекорду на сторінці вправи: текст залежить від типу виміру. */
  exerciseRecord: {
    strengthTitle: "Особистий рекорд",
    strengthEmpty: "Немає силових підходів",
    timeTitle: "Найдовший час",
    timeEmpty: "Немає записів часу",
    distanceTitle: "Найбільша дистанція",
    distanceEmpty: "Немає записів дистанції",
    paceTitle: "Темп (хв/км): кардіо",
    paceHint: "Менше – краще (швидший темп)",
  },
  activeWorkoutConflict: {
    title: "Уже є активне тренування",
    description: "Заверши поточне або викинь, тоді починай нове.",
    finish: "Завершити старе й почати нове",
    discard: "Викинути старе й почати нове",
    /** Undo «Викинути», коли вже стартувало нове: старе вертається завершеним. */
    restoredFinished: "Уже є нове тренування, тож старе повернув завершеним.",
  },
  // Header band of the active/finished-workout panel
  // (`ActiveWorkoutHeader.tsx`). V-8 audit fix: "Видалити" moved off the
  // primary action row into an overflow menu — these are the trigger +
  // menu-item labels for that menu (the "Завершити"/"Згорнути" primary
  // action itself stays a raw literal like the rest of this
  // already-allowlisted component; see `eslint.i18n-allowlist.json`).
  // Сесійний режим активного тренування — список вправ → екран вправи
  // (спека `docs/work/specs/fizruk-active-session.md`).
  session: {
    collapse: "Згорнути",
    finish: "Завершити",
    finishLong: "Завершити тренування",
    moreActions: "Ще дії з тренуванням",
    groupIntoSuperset: "Обʼєднати в суперсет",
    selectHint: "Обери 2–3 вправи",
    makeSuperset: "Суперсет",
    makeCircuit: "Коло",
    cancelSelect: "Скасувати",
    ungroup: "Розпустити групу",
    addExercise: "Вправа",
    addExerciseAria: "Додати вправу",
    addExerciseSheetTitle: "Додати вправу",
    addExerciseDone: "Готово",
    // Каталог у сесії не закривається після додавання, тож рядок мусить
    // сам показувати, що вправа вже в тренуванні — інакше успіх мовчить
    // (звіт власника 2026-09-12).
    addedBadge: "Додано",
    // Дублі дозволені, тож повторний тап має бути видимим: «Додано ×2».
    addedBadgeTimes: "×",
    // Форми для `pluralUa` у підсумку аркуша: «1 вправа», «3 вправи»,
    // «5 вправ».
    exercisesOne: "вправа",
    exercisesFew: "вправи",
    exercisesMany: "вправ",
    emptyTitle: "Поки без вправ",
    emptyBody: "Додай першу вправу.",
    exerciseOf: "вправа",
    of: "з",
    // Форми для `pluralUa`: «1 підхід», «3 підходи», «5 підходів».
    // `pluralSets` із `@sergeant/shared` дає «сет/сети/сетів» — інше слово,
    // а UI Фізрука всюди каже «підхід» (браузерний прохід 2026-09-11).
    setsOne: "підхід",
    setsFew: "підходи",
    setsMany: "підходів",
    // Конструкція «X з Y …» вимагає РОДОВОГО відмінка, а не називного:
    // «0 з 1 підходу», «3 з 3 підходів» (не «3 з 3 підходи»).
    setsGenitiveOne: "підходу",
    setsGenitiveMany: "підходів",
    // Порожнє кардіо: у рядку списку має стояти ФАКТ, а не стан рядка.
    // Раніше тут падав `stateCurrent` («поточна»), і вправа, позначена
    // бейджем як «далі», одночасно підписувалась «поточна» — знахідка
    // рев'ю 2026-09-11.
    cardioNoTime: "час не записано",
    cardioNoDistance: "дистанцію не записано",
    nextTarget: "Наступний:",
    stateDone: "зроблено",
    stateCurrent: "поточна",
    openExercise: "Відкрити вправу",
    backToList: "Список",
    prevExercise: "Попередня вправа",
    nextExercise: "Наступна вправа",
    removeFromWorkout: "Прибрати з тренування",
    aboutExercise: "Про вправу",
    exerciseStats: "Статистика вправи",
    restNow: "Відпочинок",
    restStartAria: "Почати відпочинок",
    restNextSet: "далі підхід",
    restNextExercise: "далі",
    warmup: "Розминка",
    cooldown: "Заминка",
    note: "Нотатка",
    time: "Час",
    noteTitle: "Нотатки до тренування",
    notePlaceholder: "Нотатка",
    noteDictate: "Надиктувати нотатку",
    noteHint: "необовʼязково",
    warmupAdd: "Додати",
    // Той самий родовий відмінок, що й `setsGenitive*`: «0 з 1 вправи»,
    // «1 з 3 вправ».
    exercisesGenitiveOne: "вправи",
    exercisesGenitiveMany: "вправ",
    startedAt: "з",
    repeatGhostAria: "повторити",
    repeatGhostAriaSuffix: "і почати відпочинок",
    fillRepsAria: "заповни повторення",
    columnKg: "кг",
    columnReps: "повт",
    lastTime: "Минулого разу",
    deleteLastSet: "Видалити останній підхід",
    cardioSecondsPlaceholder: "сек",
    cardioMetersPlaceholder: "метри",
    cardioDurationAria: "Тривалість у секундах",
    cardioDistanceAria: "Дистанція в метрах",
    cardioTimeHint: "Напр: планка, ізометрія",
    /** Утримання з програми: план підходів × секунд і що вписати в поле. */
    timedPlanPrefix: "План програми:",
    timedPlanTotalHint: "у поле впиши сумарний час усіх підходів",
    cardioPace: "Темп",
    cardioSpeed: "Швидкість",
    durationAria: "Тривалість тренування",
    neighboursAria: "Сусідні вправи",
    extrasAria: "Додатково",
    recoveringPrefix: "Відновлюються:",
    tooEarlyPrefix: "Ще рано:",
    injuryPrefix: "Позначено біль",
  },
  sessionHeader: {
    moreActionsAriaLabel: "Ще дії з тренуванням",
    deleteWorkout: "Видалити тренування",
  },
  restTimer: {
    add: "Додати",
    subtract: "Відняти",
    secondsSuffix: "секунд",
    skip: "Пропустити",
    // Static — does NOT interpolate `remaining`. A changing aria-label on
    // a `role="timer"` element re-triggers screen-reader announcement on
    // every 1 Hz tick; see `RestTimerOverlay.tsx` for the milestone-only
    // announcement that replaces it.
    ariaLabel: "Таймер відпочинку",
    restingPrefix: "Відпочинок",
    finished: "Відпочинок завершено",
    // Локальне сповіщення, коли відпочинок скінчився у прихованій вкладці
    // (`notifyRestFinishedIfHidden`). Заголовок — `finished`.
    notificationBody: "Час для наступного підходу",
    endingSoon: "Відпочинок закінчується",
    // Per-item quick-pick row inside `WorkoutItemCard`
    // (`WorkoutItemRestPresets.tsx`).
    presetsHeading: "Таймер відпочинку",
    presetsRecommendedPrefix: "реком.",
    presetsSecondsShort: "с",
    presetsRecommendedTitle: "Рекомендований час для",
    presetsSaveDefaultTitle:
      "Запустити й зберегти як типовий час для цієї вправи",
    // Compact single-button redesign (2026-08, item 7): the chevron
    // trigger next to the "⏱ 90с" button opens the other presets in a
    // `DropdownMenu` instead of a permanently-expanded chip row.
    presetsMenuAriaLabel: "Інші варіанти часу відпочинку",
    presetsMenuTriggerAriaLabel: "Показати інші варіанти часу відпочинку",
  },
  // "Минулого разу …" hint above a workout item
  // (`WorkoutItemLastTimeHint.tsx`). Strength items no longer render
  // this — see the per-row ghost keys below.
  lastTimeHint: {
    label: "Минулого разу",
  },
  // Підказка наступного підходу в картці вправи
  // (`WorkoutItemNextSetHint.tsx`): подвійна прогресія і м'який режим.
  nextSetHint: {
    prefix: "Наступний:",
    // Аркуш самопочуття більше не відкривається сам (redesign v3.2, позиція
    // 15), тож підказка чесно каже, що стан не врахований.
    noReadiness: "Без оцінки самопочуття.",
    kgUnit: "кг",
    targetPrefix: "ціль",
    targetSuffix: "повторень",
    softPrefix: "легше",
    softLayoff: "після паузи",
    softInjury: "після позначки болю",
    softFallback: "після перерви",
    easierPrefix: "Легше:",
    harderPrefix: "Можна більше:",
    easierNote: "сьогодні можна легше",
    harderNote: "сьогодні можна більше",
  },
  // Аркуш готовності перед стартом тренування
  // (спека docs/work/specs/fizruk-readiness-check.md).
  readiness: {
    title: "Самопочуття",
    sleepLabel: "Сон",
    sorenessLabel: "Мʼязи",
    scaleLow: "погано",
    scaleHigh: "добре",
    submit: "Готово",
    skip: "Пропустити",
    rebaselineTitle: "Схоже, план завищений",
    rebaselineBody:
      "Третій раз поспіль береш легше на цій вправі. Перерахувати план від того, що робиш насправді?",
    rebaselineConfirm: "Так, перерахувати",
    rebaselineDismiss: "Ні, лишити план",
  },
  // Per-row "було" ghost + done/delete controls inside a strength set
  // row (`WorkoutSetRow.tsx`), redesign 2026-08 (items 1-3).
  setRow: {
    numberAriaPrefix: "Підхід",
    ghostAriaPrefix: "Підставити",
    ghostAriaSuffix: "з минулого разу",
    doneAriaLabel: "зроблено, почати відпочинок",
    notDoneAriaLabel: "ще не заповнено",
    /**
     * Дія під рядками вправи (рішення founder-а 2026-11-18): кошик вийшов із
     * рядка. Видаляє останній підхід; aria-label додає «: назва вправи».
     */
    deleteLast: "Видалити підхід {n}",
    weightPlaceholder: "кг",
    repsPlaceholder: "повт.",
    weightAriaLabel: "Вага в кілограмах",
    repsAriaLabel: "Кількість повторень",
    // RPE (Borg 1..10) picker (`WorkoutSetRpeMenu.tsx`) — strictly
    // optional per-set input, closes the drift audit item where the
    // landing page promised "оцінка зусилля за Боргом" but the word
    // "Борг" and the field itself did not exist anywhere in the app.
    rpeAriaLabel: "оцінка зусилля",
    rpeNotSetAriaLabel: "не вказано",
    rpeTriggerTitle: "Оцінка зусилля (RPE)",
    rpeMenuHeading: "Зусилля (RPE)",
    rpeMenuHint: "Наскільки важко дався підхід. Шкала Борга, необовʼязково.",
    // Підпис порожньої клітинки замість прочерку: прочерк читався як
    // вимкнений контрол, і поле ніхто не знаходив (фідбек 2026-11-19).
    rpeEmptyLabel: "RPE",
    // Краї шкали словами: голі числа 1–10 без опори не кажуть, що таке «7».
    rpeLowAnchor: "1 · дуже легко",
    rpeHighAnchor: "10 · межа",
    rpeClear: "Прибрати",
  },
  // "Тип" segmented control, moved out of `WorkoutItemCard` into
  // `ExerciseDetailSheet` (`WorkoutItemTypeSwitcher.tsx`), redesign
  // 2026-08 (item 5).
  typeSwitcher: {
    heading: "Тип",
    ariaLabel: "Тип вправи",
    strengthLabel: "Силова",
    strengthAriaLabel: "Силова: кг × повтори × підходи",
    timeLabel: "Час",
    timeAriaLabel: "Час: секунди",
    distanceLabel: "Дист",
    distanceAriaLabel: "Дистанція: метри та час",
  },
  // Голосовий ввід підходу. Раніше невдалий розбір виходив мовчки: ні
  // сету, ні помилки — людина говорила, бачила чип із текстом і не
  // розуміла, чому нічого не сталось. Текст називає робочу форму, бо
  // найчастіша причина — саме формулювання, а не збій.
  voiceSet: {
    notParsed:
      "Не розчув вагу й повтори. Скажи, наприклад: «жим 80 кг 8 разів».",
  },
  // Повноекранний перегляд двох кадрів вправи
  // (`ExercisePhotoViewer.tsx`). Кадри це фази одного руху, тому підписи
  // говорять про рух, а не про «фото 1 / фото 2».
  photoViewer: {
    closeLabel: "Закрити перегляд",
    nextFrameLabel: "Наступний кадр",
    playLabel: "Рух",
    stopLabel: "Стоп",
    startAlt: "початкове положення",
    endAlt: "кінцеве положення",
    hint: "Тап по фото міняє кадр, «Рух» чергує їх сам.",
    singleFrame: "У цієї вправи один кадр.",
  },
  // Compact recovery-warning chip next to the exercise title
  // (`WorkoutItemRecoveryChip.tsx`), redesign 2026-08 (item 6).
  recoveryChip: {
    triggerAriaLabel: "Попередження про відновлення",
    detailAriaLabel: "Деталі попередження про відновлення",
    injuryLine: "Ти позначив біль. Навантажувати цю групу не раджу.",
    redPrefix: "Ще не відновились:",
    yellowPrefix: "Краще почекати:",
  },
  dayPlan: {
    assignedTemplate: "Призначений шаблон",
    removeTemplate: "Зняти",
    exercises: "Вправи",
    emptyTitle: "Тренування не призначено",
    emptyDescription: "Обери шаблон нижче.",
    changeTemplate: "Змінити шаблон",
    chooseTemplate: "Обрати шаблон",
    noTemplates: "Шаблонів поки немає. Створи їх у Фізруку → Тренування.",
  },
  // Progress page (`pages/Progress.tsx`) — analytics dashboard, PR board.
  progress: {
    title: "Прогрес",
    measurementsCount: "Заміри",
    measurementsTitle: "Заміри тіла",
    measurementsSubtitle: "Обхвати й динаміка",
    measurementOne: "замір",
    measurementFew: "заміри",
    measurementMany: "замірів",
    emptyTitle: "Даних ще немає",
    emptyDescription: "Запиши тренування або заміри.",
    crossModuleHeading: "Активність з інших модулів",
    weight: "Вага",
    // Точка відліку дельти: вага має різні дельти на Тілі, Прогресі й
    // Замірах, і без підпису вони читались як суперечність.
    deltaFromPrevious: "від попереднього",
    deltaSincePrefix: "з",
    bodyFat: "% жиру",
    weightTrend: "Динаміка ваги",
    weightMetricLabel: "вагу тіла",
    bodyFatTrend: "Динаміка % жиру",
    bodyFatMetricLabel: "відсоток жиру",
    wellbeing: "Самопочуття",
    muscleVolume: "Обʼєм по мʼязах",
    // З 2026-11-19 обʼєм — робочі підходи за тиждень, а не внутрішній бал
    // «у. о.», з яким людина не мала з чим звірити число (фідбек власника).
    muscleVolumeUnit: "підх.",
    // Звідки береться половинка: інакше «2,5 підх.» читалось би як помилка.
    muscleVolumeHint:
      "Робочі підходи за тиждень. Мʼяз, що лише допомагає у вправі, отримує пів підходу.",
    muscleVolumeEmptyDescription: "Немає силових підходів за останні 4 тижні.",
    // Матриця «мʼяз × тиждень». Плейсхолдери підставляються на місці
    // виклику — та сама конвенція, що в гребені Фініка: `MessageCatalog`
    // типізований як `string | MessageCatalog`, тож функції в каталозі
    // неможливі.
    muscleVolumeAria: "Обʼєм по мʼязах за чотири тижні",
    muscleVolumeWindowHint: "Чотири тижні, зліва направо, останній справа",
    muscleVolumeRowSpoken:
      "{label}, по тижнях: {values}. Цього тижня: {latest}.",
    // Тиждень без жодного запису — справжній нуль, а не пропуск: людина
    // не тренувалась, і це відповідь, а не брак даних.
    muscleVolumeRestWeek: "нуль",
    recordsHeading: "Рекорди (PR)",
    shown: "показано",
    filterAll: "Всі",
    noPrTitle: "Поки немає силових PR",
    noPrGroupTitle: "Немає PR для цієї групи мʼязів",
    noPrDescription: "Рекорди рахуються з підходів із вагою.",
    noPrGroupDescription: "Спробуй іншу групу або скинь фільтр.",
  },

  // Programs page (`pages/Programs.tsx`) — built-in training programmes.
  programs: {
    title: "Програми",
    stop: "Зупинити",
    active: "Активна",
    // Ти-форма (style-guide.uk.md) — префікс перед назвою активної
    // програми, наприклад "Активна: Push Pull Legs".
    activeProgramPrefix: "Активна:",
    // Ти-форма плейсхолдера, коли жодна програма ще не активна.
    subtitleDefault: "Обери тренувальну програму",
    daysPerWeekSuffix: "дн/тиждень",
    // Невидимі префікси міток картки: «Початковий» чи «Гиря» без
    // контексту скрінрідер читає як слово ні про що.
    levelSrPrefix: "Рівень:",
    equipmentSrPrefix: "Обладнання:",
    activate: "Активувати",
    startToday: "Розпочати сьогодні",
    restToday: "Сьогодні відпочинок",
    scheduleHeading: "Розклад та вправи",
    daysPrefix: "День",
    restLabel: "Відпочинок:",
    progressionLabel: "Прогресія:",
    missingExercises:
      "Вправ програми немає в каталозі. Додай їх вручну з тими самими ID.",
    // Details toggle (`aria-expanded` button in the program card footer).
    details: "Деталі",
    // Day-strip screen-reader summary — see `role="img"` aria-label in
    // Programs.tsx. Split into prefix/suffix around the interpolated
    // program name + day-label list (catalog strings stay plain, no
    // template functions — see `MessageCatalog` comment on
    // `measurementGuideRows` below).
    scheduleAriaPrefix: "Розклад програми",
    scheduleAriaSuffix: "(тренувальні дні), решта днів відпочинок",
  },

  // Measurements page (`pages/Measurements.tsx`) — body-measurements log.
  measurements: {
    manual: "Мануал",
    // Без гліфа «→» — стрілку малює `Icon name="chevron-right"` на call-site
    // (`Measurements.tsx`), як і «←» у `guideBack` нижче.
    manualLink: "Як правильно робити заміри",
    manualLinkNewTab: "(відкриється в новій вкладці)",
    // Стрілку малює `Icon name="chevron-left"` на call-site
    // (`Measurements.tsx`), а не гліф «←» усередині рядка — див. коментар
    // біля `finyk.debtTxLink.back`.
    guideBack: "Назад до замірів",
    guideTitle: "Як правильно робити заміри",
    guideIntro:
      "Міряйся в однакових умовах: вранці, до їжі й тренування, у легкому одязі. Стрічка лежить горизонтально, прилягає до шкіри, але не стискає.",
    guideStep1: "Стань рівно, розслаб плечі й дихай звичайно.",
    guideStep2:
      "Груди вимірюй по найширшій частині, талію – посередині між нижнім ребром і верхом тазової кістки після звичайного видиху.",
    guideStep3:
      "Стегна вимірюй по найширшій частині сідниць; руки й ноги – в тому самому місці та з того самого боку щоразу.",
    guideStep4:
      "Зроби два виміри. Якщо вони помітно різняться, повтори й запиши середнє значення.",
    guideDisclaimer:
      "Інструкція для відстеження прогресу, не медична діагностика.",
    guideWhoLink: "Коротка інструкція CDC",
    guideCdcLink: "Як виміряти талію · NHS",
    guideMetricHeader: "Замір",
    guidePlaceHeader: "Де міряти",
    guideTechniqueHeader: "Як тримати стрічку",
    records: "Записів",
    last: "Останній",
    addButton: "+ Замір",
    addHeading: "Додати замір",
    invalidValue: "Неправильне значення",
    notANumber: "Введи число, наприклад 82,5",
    submit: "Зберегти замір",
    lastEntry: "Останній замір",
    weighedOn: "Зважування",
    history: "Історія",
    deleteAria: "Видалити замір",
    emptyTitle: "Поки замірів немає",
    emptyDescription: "Додай перший запис.",
    // Історія показує лише перші 4 з 14 можливих полів на рядок — суфікс
    // під кнопкою розкриття решти (`+3 ще`); розкритий стан несе шеврон.
    moreFieldsSuffix: "ще",
    showAllFieldsAriaSuffix: "показники запису від",
    // V-9: форма «Додати замір» показує одразу лише 3 найчастіші поля
    // (вага, % жиру, талія); решта 11 — за цим тоглом. Окремі ключі від
    // `moreFieldsSuffix` вище навмисно — той суфікс
    // ховає ЗБЕРЕЖЕНІ поля рядка історії, ця — порожні поля форми ДОДАВАННЯ.
    addFormMoreFields: "Більше полів",
    addFormFewerFields: "Менше полів",
  },

  // Body page (`pages/Body.tsx`) — daily weight / sleep / wellbeing log.
  body: {
    title: "Тіло",
    subtitle: "Вага · сон · самопочуття",
    weight: "Вага",
    sleep: "Сон",
    kgUnit: "кг",
    hoursUnit: "год",
    formAriaLabel: "Записати показники",
    formHeading: "Записати сьогодні",
    entryEmpty: "Заповни хоч одне поле.",
    weightLabel: "Вага (кг)",
    sleepLabel: "Сон (год)",
    energyLevel: "Рівень енергії",
    energyShort: "Енергія",
    mood: "Настрій",
    note: "Нотатка",
    notePlaceholder: "Як почуваєшся сьогодні",
    trendsCollecting: "Графіків ще немає",
    trendsCollectingDescription:
      "Графіки зʼявляться після двох записів ваги, сну чи енергії.",
  },

  // Body atlas (`components/BodyAtlas.tsx`) — interactive muscle silhouette.
  atlas: {
    imageLabel: "Атлас мʼязів, вигляд {view}",
    viewFront: "спереду",
    viewBack: "ззаду",
    emptyTitle: "Обери мʼяз",
    // Fixed 2026-08-08 (fizruk audit wave 2, defect #4): the old copy also
    // invited touching the leader-line *name* text, but that text sits in
    // an `aria-hidden` decorative group and was never a real click target —
    // only the muscle group on the silhouette itself is.
    emptyDescription: "Стан і вправи групи відкриваються тапом по силуету.",
    // Prefix for the `useAnnounce()` call fired on muscle selection
    // (`role="button"` on the silhouette has no native selected-state
    // announcement, so this carries it to screen readers explicitly).
    selectedPrefix: "Обрано:",
    // Мініатюра на «Моє тіло»: клікабельний лише силует. Перемикач боку
    // лишається поза цією кнопкою — інакше гортання мініатюри на місці
    // неможливе (див. AI-DANGER біля `onOpenFull` у `BodyAtlas.tsx`).
    openFullLabel: "Відкрити атлас мʼязів за силуетом",
  },

  // Body journal (`pages/Body/JournalSection.tsx`, `JournalEntryCard.tsx`).
  journal: {
    title: "Журнал",
    sectionAriaLabel: "Журнал записів",
    deleteEntryAriaLabel: "Видалити запис",
    weightLabel: "Вага:",
    sleepLabel: "Сон:",
    energyLabel: "Енергія:",
    moodLabel: "Настрій:",
    // «Показати ще» affordance (defect #1 — the header badge used to claim
    // the full count while the list silently truncated to a fixed page).
    // Rendered as `${shownPrefix} ${visibleCount} ${shownOfWord} ${totalCount}`
    // — plain-string catalogue, same convention as `exercise.historyShownPrefix`.
    shownPrefix: "Показано",
    shownOfWord: "з",
    showMore: "Показати ще",
  },

  /**
   * «Що болить» — модель «не можна» (ADR-0083).
   *
   * Копірайт навмисно не обіцяє безпеки: продукт не діагностує й не лікує
   * (канон fizruk §5), він лише перестає радити те, що перетинається з
   * позначкою. Формулювання «вбережу від травми» тут — продуктовий баг.
   */
  injuries: {
    title: "Що болить",
    description:
      "Позначене зникає з порад, поки не знімеш позначку. Можна позначити мʼяз, суглоб чи відділ хребта.",
    empty:
      "Нічого не позначено. Познач зону, і я не радитиму вправ, що її навантажують.",
    activeListLabel: "Активні позначки болю",
    markCta: "Позначити зону",
    // Атлас лише показує позначки; ставлять їх на «Моє тіло» — єдиному
    // домі цієї дії після зняття дубль-пікера 2026-08-08.
    markOnBodyCta: "Позначити на «Моє тіло»",
    collapseCta: "Згорнути",
    clearCta: "Зняти",
    submit: "Позначити біль",
    groupZones: "Суглоби й хребет",
    groupMuscles: "Мʼязи",
    saveCta: "Зберегти позначки",
    /** Короткі підписи кнопок кроку болю: у два рядки на 360 px не переносяться. */
    shortSave: "Зберегти",
    musclesToggleHint: "розгорнути",
    markedSuffix: "уже позначено",
    today: "сьогодні",
    yesterday: "вчора",
    // Не «біль після тренування»: так читалась і звичайна крепатура, а
    // позначка — не оцінка дня, вона виключає зону з порад, доки її не
    // знімуть вручну. Позначена крепатура тихо вимикала б ноги в порадах
    // на тижні (фідбек власника 2026-11-19). Дією, не питанням: заголовок
    // локалі питає лише в підтвердженнях (`copy.slop.test.ts`).
    finishTitle: "Позначити травму чи гострий біль",
    finishDescription:
      "Крепатуру позначати не треба: відновлення її враховує. Познач зону, якщо болить різко, у суглобі чи незвично. Вона зникне з порад, поки не знімеш позначку в «Моє тіло». Медичних порад тут немає.",
    skip: "Нічого не позначати",
    skipShort: "Пропустити",
    clearedToast: "Позначку болю знято.",
    clearFailedToast: "Не вдалося зняти позначку. Спробуй ще раз.",
    savedToast: "Позначку болю збережено.",
    saveFailedToast: "Не вдалося зберегти позначку. Спробуй ще раз.",
    disclaimer:
      "Це не медична порада: Сержант не діагностує й не лікує. Позначка лише прибирає з порад вправи, що перетинаються з нею. Для власних вправ перевірка за суглобом неможлива, лише за мʼязом.",
  },
  /**
   * Чесність recovery-поради (аудит E-2/E-3/E-7).
   *
   * Три різні зізнання, які легко переплутати в одне «щось не так»:
   * репліка може не бачити всієї історії, журнал самопочуття міг
   * застаріти, а самі пороги калібровані на одному тілі. Кожне має свій
   * рядок — і жодне не звучить як вибачення: це межі обіцянки, а не збій.
   */
  recoveryHonesty: {
    staleReplicaTitle: "Порада з неповних даних",
    staleReplicaNote:
      "Цей пристрій давно не синхронізувався. Якщо ти тренувався з телефону, тут цього ще не видно.",
    pendingOpsNote:
      "Частина змін ще не на сервері, на іншому пристрої картина інша.",
    neverSyncedNote: "Синхронізації ще не було, показую дані цього пристрою.",
    lastSyncPrefix: "останній синк",
    hoursAgoSuffix: "год тому",
    staleWellbeingTitle: "Журнал самопочуття застарів",
    staleWellbeingNote:
      "Запис про сон чи енергію старший за 3 дні, у відновленні його вже не враховано.",
    n1Note:
      "Пороги підібрані на одному тілі: це орієнтир, не медичний норматив.",
    // Рамка блоку, а не виноска під ним. Whoop отримав попереджувальний
    // лист FDA (2025-07) саме за функцію, подану як медичну; ми називаємо
    // жанр вголос ДО того, як людина прочитає «готово» чи «рано».
    // «медична» тут несе межу компетенції: на екрані «Тіло» це єдиний
    // рядок блоку, видимий без тапу, решта під розкривайкою.
    observationBadge: "Орієнтовна оцінка без медичних висновків",
    // Межа компетенції продукту. Recovery рахується з навантаження, сну й
    // енергії — біль у цю модель не входить взагалі, тож застосунок про
    // нього нічого не знає і не має вдавати, що знає.
    medicalNote: "Якщо щось болить або турбує, звернись до лікаря.",
  },
  /**
   * Старіння 1RM і протокол повернення (канон `fizruk.md` §6).
   *
   * Тон — за `docs/product/copy/style-guide.uk.md`: констатація без
   * докору. Перерва не провал, а регрес не привід соромитись, тож копія
   * пояснює ЧОМУ число інше, а не оцінює людину.
   */
  oneRmAging: {
    staleTitle: "Рекорд застарів",
    staleNote: "Останній підхід був давно, тож рахую від обережнішого числа.",
    comebackTitle: "Повертаєшся після перерви",
    comebackNote:
      "Після перерви рахую від обережнішого числа, доки ваги не наблизяться до колишніх.",
    injuryTitle: "Повернення після позначки",
    injuryNote:
      "Ти щойно зняв позначку. Перші тижні рахую від зниженого орієнтира.",
    referenceLabel: "орієнтир",
    kgUnit: "кг",
    peakLabel: "рекорд",
    reducedSuffix: "від рекорду",
    lastSessionPrefix: "останній підхід",
    daysAgoSuffix: "дн. тому",
    regressionTitle: "Зараз нижче за пік",
    regressionNote: "Після перерви так буває. Повертайся поступово.",
  },

  /**
   * 02-A — read-only summary of a finished workout, rendered on the same
   * route (`/fizruk/workout/<id>`) that used to dead-end into "Активне
   * тренування не знайдено" once the session was ended. Owned by
   * `WorkoutSummaryView`.
   */
  workoutSummary: {
    title: "Тренування завершено",
    // Момент петлі винагороди (ADR-0096): один рядок під датою, лише коли
    // завершення щось справді змінило. Плейсхолдери склеюються на місці.
    moments: {
      threshold:
        "Тренувань досить для нового висновку: «{detail}». Він уже у Звітах.",
      approach: "До висновку про найкращий день для тренувань лишилось {n}.",
    },
    itemsLabel: "Вправ",
    /**
     * Зроблені з усіх, коли зроблено не всі (рішення founder-а 2026-11-18).
     * «з» не відмінюється, тож форма одна для будь-яких чисел.
     */
    itemsDoneOf: "{done} з {total}",
    setsLabel: "Підходів",
    volumeLabel: "Обʼєм",
    // Per-set effort rating, shown inline next to "80×8" ONLY when the set
    // carries one — RPE stays optional end-to-end (`WorkoutSetRpeMenu`).
    rpeLabel: "RPE",
    // PR-Z3 (аудит 2026-09-13, хвиля 6): це `computeWorkoutTonnageKg` —
    // сума `вага_кг × повторення`, не маса в кілограмах. Було "кг", що
    // читалось як реальна вага; канонічний варіант — "кг×повт", уже
    // задокументований у `Measure.tsx` і чинний у `WeeklyVolumeChart`.
    kgUnit: "кг×повт",
    wellbeingPrefix: "Самопочуття:",
    energyLabel: "енергія",
    moodLabel: "настрій",
    outOfFive: "/5",
    noteHeading: "Нотатка",
    repeatCta: "Повторити це тренування",
    /**
     * ux-11 (аудит 2026-10-01): свайп в історії — touch-only жест, тож
     * видалення завершеного тренування мусить мати кнопку, доступну мишею
     * й клавіатурою. Тост з undo — `workoutHistory.deletedToast`.
     */
    deleteCta: "Видалити тренування",
    notFoundTitle: "Тренування не знайдено",
    notFoundDescription: "Його видалено, або посилання застаріло.",
    backToWorkouts: "До тренувань",
    /**
     * data-37 (аудит 2026-10-01): «Завершити» на сесії довшій за правдоподібну
     * (забули закрити, або ретро з описаним кінцем) більше не зберігає її
     * мовчки. Підпис пояснює причину і дає виправити кінець тут же.
     */
    longSession: {
      title: "Тренування вийшло задовгим",
      description: "Від початку минуло {len}. Вкажи, коли воно закінчилось.",
      endLabel: "Завершення",
      invalid: "Завершення має бути після початку, але не в майбутньому.",
      confirm: "Завершити з цим часом",
      keepAsIs: "Лишити як є",
    },
    /** Редактор часу на підсумку завершеного тренування (data-37). */
    timeEditor: {
      edit: "Змінити час",
      save: "Зберегти час",
      startLabel: "Початок",
      endLabel: "Завершення",
      invalid: "Завершення має бути після початку, але не в майбутньому.",
    },
    /**
     * PR-Z1 (аудит 2026-09-13, хвиля 3): завершене тренування раніше не
     * мало жодного виходу, крім «Повторити це тренування» — сесійний
     * хром (`FizrukApp.sessionMode`) знімає шапку й нав на всьому
     * `page === "workout"`, а ця гілка єдина лишалась без власної
     * кнопки виходу. Той самий пункт призначення, що й `backToWorkouts`
     * («workouts»), формулювання — як у сусіднього `workoutHistory.backAria`.
     */
    backAria: "Повернутись до тренувань",
  },

  /**
   * 03-A — dedicated history route (`/fizruk/history`). Pure read list:
   * no "+ Нове" / "Шаблони" start-CTAs here — starting a session lives
   * only on the Workouts home (`WorkoutsHome`). Owned by
   * `WorkoutHistoryList` + `pages/WorkoutHistory.tsx`.
   */
  workoutHistory: {
    title: "Історія тренувань",
    subtitlePrefix: "Завершено:",
    // PR-Z7: `backAria` знято разом зі стрілкою сторінки. Вихід із
    // `/fizruk/history` тепер один і належить шапці модуля, тож рядок
    // лишався б підписом до кнопки, якої немає.
    emptyTitle: "Поки немає тренувань",
    emptyDescription: "Завершених тренувань ще немає.",
    startCta: "Почати тренування",
    endedBadge: "Завершене",
    activeBadge: "Активне",
    /**
     * Легка активність (канон §8, 2026-09-15): запис коротший за 20 хв і
     * менш ніж на три підходи — на дні є, серію не рухає. Позначка існує,
     * щоб два різні стани не виглядали однаково в історії.
     */
    lightBadge: "легке",
    deletedToast: "Тренування видалено",
  },

  /**
   * 04-A — permanent "Програми" row in the Workouts-home "Довідники" block
   * (`WorkoutsHome.tsx`). Previously Programs was reachable only from the
   * empty-plan hero card on Огляд, which disappears once a workout starts.
   */
  programsRow: {
    title: "Програми",
    subtitle: "Спліти з розкладом",
    activePrefix: "Активна:",
  },
  strongImport: {
    title: "Імпорт Strong",
    description:
      "Завантаж CSV з тренуваннями Strong, звір назви вправ і підтвердь запис.",
    open: "Імпортувати Strong",
    rowTitle: "Імпорт Strong",
    rowSubtitle: "CSV тренувань і ваги тіла",
    workoutFile: "Файл тренувань",
    weightFile: "Файл ваги тіла (опційно)",
    weightUnit: "Одиниця ваги у файлі тренувань",
    workouts: "Тренування",
    workoutsShort: "трен.",
    sets: "Підходи",
    setsShort: "підх.",
    restTimers: "Таймери",
    weightRows: "Вага тіла",
    unresolvedTitle: "Потребують звіряння",
    autoMatchedTitle: "Зіставлено автоматично",
    chooseExerciseAriaPrefix: "Обрати вправу для",
    skipExercise: "Пропустити цю назву",
    allMatched: "Усі назви вправ зіставлено автоматично.",
    confirm: "Записати імпорт",
    parseFailed: "Не вдалося прочитати CSV. Перевір файл і спробуй ще раз.",
    savedPrefix: "Імпорт записано:",
  },
} as const;
