/** Status: Active */
// Тексти карток Головної, розмов і звітів поза початковою збіркою.
export const hubMessages = {
  // Канон hub-coach §8 — згода ПЕРЕД незворотною дією. Копія називає
  // інструменти поіменно (список рендериться окремо): згода без предмета
  // не є згодою.
  destructiveConfirm: {
    title: "Підтверди дію",
    body: "Сержант хоче виконати:",
    confirm: "Виконати",
    cancel: "Скасувати",
  },
  chatQuickActions: "Записати",
  // Приклад звʼязку на екрані вітання (С-4 (а), спека
  // `hub-newcomer-card-and-insights.md`). Фраза дослівно з курованої пари
  // `workout_volume × spending` (`CURATED_PAIR_PHRASES`), тримає тест. Без
  // числа порогу: перший екран не показує цифр до першого запису
  // (інваріант `WelcomeScreen.test.tsx`); число несе картка хаба нижче.
  firstLocalResult: {
    finyk: "Запиши покупку й побачиш суму витрат за день.",
    fizruk: "Запиши тренування, щоб побачити його в історії.",
    routine: "Створи звичку й познач її виконання в календарі.",
    nutrition: "Додай страву з калорійністю й побачиш підсумок за день.",
  },
  welcomeLinkExamplePhrase:
    "більший обсяг тренувань збігається з меншими витратами",
  welcomeLinkExample: "Сержант може перевірити, чи {phrase}.",
  // Картка порожнього хаба на місці смуги «Модулів увімкнено: N з 4»
  // (С-4 (а), П-20 (А), спека `hub-newcomer-card-and-insights.md`).
  newcomerTimeline: {
    title: "Що зʼявиться і коли",
    bankFactsWhat: "Три факти з історії банку",
    bankFactsWhen: "Одразу після підключення Monobank",
    weekReportWhat: "Звіт тижня",
    // Те саме формулювання, що в порожньому стані `WeeklyDigestCard`.
    weekReportWhen: "Коли завершиться тиждень",
    linksWhat: "Звʼязки між сферами",
    linksWhen:
      "Перші порівняння після двох тижнів записів у двох сферах, найчастіше після місяця",
    linksProgress: "{value} з {max} {unit}",
    // Поріг днів пройдено, а помітного звʼязку немає (картка живе саме
    // тоді). Обіцянка «після …» поруч із повною смугою читалась як
    // невиконана (аудит екранів з даними 2026-12-14).
    linksReached: "{days} {unit} уже є, помітного звʼязку поки немає",
  },
  // Три факти з історії банку в перший тиждень (С-4 (б), П-21 (А)).
  bankFacts: {
    title: "Що видно з історії банку",
    topCategory:
      "Найбільша категорія: {category}, {amount} ({pct} усіх витрат)",
    recurring: "Регулярних платежів: {count}, найбільший {name}, {amount}",
    weekday: "Найдорожчий день тижня: {weekday}, у середньому {amount}",
    largest: "Найбільша разова операція: {amount}, {description}, {date}",
    largestNoDescription: "Найбільша разова операція: {amount}, {date}",
    ok: "Зрозуміло",
    dismiss: "Закрити факти з історії банку",
  },

  digestBack: "Назад",
  digestNext: "Далі",
  digestDone: "Готово",
  digestPause: "Пауза",
  digestResume: "Продовжити",
  digestNoRecords: "За цей тиждень немає записів.",
  digestAsOf: "На момент складання звіту",
  digestHidden: "Суми приховано",
  weeklyDigestTitle: "Щотижневий дайджест: сторіс",
  chatOfflineNotice:
    "Сержант відповідає лише з інтернетом. Записи модулів доступні й офлайн.",
  // HubReports per-domain cards (NutritionCard / RoutineCard) — shared
  // inline labels for the lazy-loaded report charts.
  reportNoData: "Немає даних",
  // Згорнута картка без записів каже факт, а не «–» (screen-rules, 9).
  reportNoRecords: "немає записів",
  // Калорії в «Звітах» це середнє, а не сума, як витрати поруч. Число днів
  // те саме, на яке поділено суму.
  reportKcalAverage: "Середнє за {n} {days} із записами",
  reportKcalAverageCounted: "Середнє за {n} {days} з калоріями",
  reportKcalOneDay: "Записи за 1 день",
  reportKcalOneDayCounted: "Калорії є за 1 день",
  reportKcalUnknown: "калорійність невідома",
  reportChartAria: "Графік",
  reportPrevious: "Минулий:",
  reportPreviousToDate: "Минулий за ті ж дні:",
  // Порожній стан картки звіту, коли даних нема ні в поточному, ні в
  // минулому вікні: що відсутнє + де це зробити (гайд копірайту §5).
  // Нуль тут не результат, а старт (критика екранів 2026-09-23).
  reportEmptyWorkouts: "Тренувань ще не було. Перше запиши у Фізруку.",
  reportEmptyHabits: "Звичок ще немає. Додай першу в Рутині.",
  reportEmptyExpenses: "Витрат ще не записано. Додай першу у Фініку.",
  reportEmptyMeals: "Прийомів їжі ще не записано. Додай перший у Їжі.",
  // Нульова дельта до попереднього періоду — без стрілки (DeltaChip,
  // анти-слоп аудит 2026-09-01 F4).
  reportDeltaFlat: "без змін",
  // Відсоткова метрика (звички): різниця подається в процентних пунктах,
  // бо «−8%» між 75% і 69% читалось як відносна зміна (−8,3%), а не як 6 п.п.
  // (FULL-20261126, звіти хабу). Повна форма для озвучення й підказки.
  reportDeltaPercentPoints: "п.п.",
  reportDeltaPercentPointsFull: "процентних пунктів",
  // Незавершений період порівнюється зі зрізом такої самої довжини, тому
  // «минулий» тут менший за те, що людина бачить на екрані минулого періоду.
  reportPartialNoteWeek:
    "Тиждень ще не скінчився: порівнюю з такою самою кількістю перших днів минулого тижня.",
  reportPartialNoteMonth:
    "Місяць ще не скінчився: порівнюю з такою самою кількістю перших днів минулого місяця.",

  // PR-42 — Free-tier chat-usage counter pill (`ChatUsageCounter.tsx`,
  // rendered in `HubChatHeader`). Hidden for Pro (unlimited). Numbers are
  // interpolated at the call-site. Видимий текст короткий, щоб уміщався в
  // шапці на 390 px; про понеділок каже aria-label і title.
  // Одиниця: ДІЯ Сержанта, не повідомлення: AI-5 рішення 1 (`docs/work/
  // audits/2026-09-01-product-audit/findings.md`) зробило хід з дією
  // (tool-round-trip) рівно одним списанням, тож «дія» = один хід.
  // Відро тижневе (спека access-tiers): 20 дій на ISO-тиждень, скидання в
  // понеділок 00:00 за Києвом.
  chatUsageShort: "{used} із {limit} дій",
  chatUsageAriaPrefix: "Використано",
  chatUsageAriaSuffix: "дій Сержанта цього тижня, ліміт оновиться в понеділок",
  chatUsageExhausted: "Тижневий ліміт Сержанта вичерпано. Подивись плани",
} as const;
