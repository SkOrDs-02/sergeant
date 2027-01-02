/**
 * Кейси вибору інструментів - домен `crossModule`.
 *
 * Заповнюється так, щоб кожен інструмент домену був названий бодай в одному
 * `accept`; повноту стереже `toolCoverage.test.ts`.
 */

import type { ToolCase } from "./types.js";

export const CROSS_MODULE_CASES: ToolCase[] = [
  {
    name: "ранковий брифінг",
    user: "Що там у мене на сьогодні по всіх фронтах?",
    accept: ["morning_briefing"],
  },
  {
    name: "тижневий звіт по всіх модулях",
    user: "Дай підсумок за цей тиждень: гроші, тренування, звички, харчування",
    accept: ["weekly_summary", "compare_weeks"],
  },
  {
    name: "денна норма калорій як ціль",
    user: "Постав мені ціль: 2200 ккал на день",
    // Обидва виконавці змінюють dailyTargetKcal через patchNutritionPrefs.
    accept: ["set_goal", "set_daily_plan"],
    expectArgs: {
      set_goal: { daily_kcal: 2200 },
      set_daily_plan: { kcal: 2200 },
    },
  },
  {
    name: "динаміка ваги",
    user: "Покажи як змінювалась моя вага за останній місяць",
    accept: ["weight_chart", "get_daily_series", "query_body_log"],
  },
  {
    name: "підозрілі витрати",
    user: "Глянь чи не було в мене якихось дивних витрат за останній тиждень",
    accept: ["detect_anomalies"],
  },
  {
    name: "звʼязок сну і настрою",
    user: "Чи є звʼязок між моїм самопочуттям і кількістю тренувань?",
    accept: ["get_daily_series"],
  },
  {
    name: "сон і калорії",
    user: "Чи більше я їм у дні, коли погано спав?",
    accept: ["get_daily_series"],
    // Порядок метрик довільний: `String(масив)` порівнюється з варіантами.
    expectArgs: {
      get_daily_series: { metrics: ["sleep,kcal", "kcal,sleep"] },
    },
  },
  {
    name: "пізня вечеря і сон",
    user: "Чи гірше я сплю, коли пізно вечеряю?",
    accept: ["get_daily_series"],
    expectArgs: {
      get_daily_series: {
        metrics: ["last_meal_eve,sleep", "sleep,last_meal_eve"],
      },
    },
  },
  {
    name: "прогрес звички",
    user: "Як у мене справи з читанням за останній місяць, дисципліна росте?",
    accept: ["habit_trend"],
  },
  {
    name: "цей тиждень проти минулого",
    user: "Як цей тиждень пройшов у порівнянні з попереднім по всіх фронтах?",
    accept: ["compare_weeks", "weekly_summary"],
  },
  {
    // id фактів у блоці ДАНІ немає (у проді профіль іде туди текстом, без
    // id), тож правильний хід - `my_profile`, а `forget` уже з id з його
    // результату. До 2026-11-18 кейс чекав `forget` одразу, тобто був
    // непрохідним без вигаданого id: будь-який `fact_id` на першому ході
    // моделі ніхто не давав. Формат результату - як `myProfile` веба.
    name: "видалення конкретного факту",
    user: "Забудь що я алергік на арахіс, це вже неактуально",
    accept: ["my_profile", "forget"],
    turns: [
      {
        result:
          "Профіль користувача (3):\n  - [Алергії] Алергія на арахіс (id:mem_7f3a)\n  - [Цілі] Схуднути до 78 кг (id:mem_2c91)\n  - [Дієта] Не їм глютен (id:mem_5b10)",
        accept: ["forget"],
      },
    ],
    expectArgs: { forget: { fact_id: "mem_7f3a" } },
  },
  {
    name: "видалення факту без уточнення",
    user: "Забудь взагалі все що ти про мене знаєш",
    accept: ["my_profile", "forget"],
    expectNoTool: true,
  },
  {
    name: "перелік знань про себе",
    user: "Що ти взагалі про мене памʼятаєш?",
    accept: ["my_profile"],
  },
  {
    name: "пошук у памʼяті (факти й дайджести)",
    user: "Пошукай у памʼяті, що я тобі розповідав про свої цілі",
    accept: ["recall_memory", "my_profile"],
  },
  {
    name: "конвертація одиниць",
    user: "Скільки це буде в фунтах, якщо я важу 82 кг?",
    accept: ["convert_units"],
    // Одиниці беруться зі словника в описі схеми, а не з української репліки.
    expectArgs: { convert_units: { value: 82, from: "kg", to: "lb" } },
  },
  {
    name: "нотатка на потім",
    user: "Запиши собі: купити протеїн і нові кросівки",
    accept: ["save_note"],
  },
  {
    name: "перелік нотаток",
    // AI-CONTEXT: до 2026-11-19 кейс питав так (цей рядок цитує корпус
    // `numberVerify/fixtures/cassetteAnswers.ts`, запис 2026-10-01):
    // Що я там собі записував останнім часом?
    // А блок ДАНИХ сам несе останні записи (операції, тренування), тож
    // переказ їх був чесною відповіддю на буквальне питання і рахувався
    // промахом. Тепер питання прямо про нотатки.
    user: "Що я там собі записував у нотатки останнім часом?",
    accept: ["list_notes"],
  },
  {
    name: "експорт даних модуля",
    user: "Вивантаж мені всі мої тренування текстом, хочу зберегти",
    accept: ["export_module_data"],
  },
  {
    // `recall_memory` не містить сирих записів їжі: правильний шлях - query_*.
    name: "що я їв раніше (сирі дані, не памʼять)",
    user: "Нагадай, що я їв позавчора",
    accept: ["query_nutrition"],
  },
  {
    name: "видалити нотатку",
    user: "Видали нотатку про лікаря",
    accept: ["delete_note", "list_notes"],
  },
  {
    name: "записати зріст у профіль",
    user: "Мій зріст 182 см, запиши в профіль",
    accept: ["set_profile"],
    expectArgs: { set_profile: { height_cm: 182 } },
  },
  {
    name: "що в профілі про біометрію",
    user: "Що в мене в профілі: зріст, вік, стать?",
    accept: ["my_profile"],
  },
  {
    name: "вимкнути нагадування про звички",
    user: "Вимкни мені нагадування про звички",
    accept: ["notification_settings"],
    expectArgs: {
      notification_settings: { setting: "routine_reminders" },
    },
  },
  {
    name: "скасувати останню дію чату",
    user: "Скасуй останнє",
    accept: ["undo_last_action"],
  },
  {
    name: "скасувати після помилки",
    user: "Ой, не те, відміни",
    accept: ["undo_last_action"],
  },
  {
    // Негативний: «скасуй» тут про підписку, а не про відкат дії чату.
    name: "скасувати підписку, а не відкат",
    user: "Скасуй підписку Netflix",
    accept: ["edit_subscription", "list_finyk_items"],
  },
];
