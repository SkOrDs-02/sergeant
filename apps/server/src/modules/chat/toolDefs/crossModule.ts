import type { AnthropicTool } from "./types.js";

export const CROSS_MODULE_TOOLS: AnthropicTool[] = [
  {
    name: "morning_briefing",
    description:
      "Брифінг на сьогодні: заплановані тренування, звички на сьогодні, калорії. Лише ці блоки (бюджету немає; ліміти дивись у контексті). Повертає текст.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "weekly_summary",
    description:
      "Тижневий підсумок: витрати, тренування, звички, харчування. Повертає цифри без рекомендацій.",
    input_schema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "set_goal",
    description:
      "Зберегти денну норму калорій (ккал/день) у Харчуванні. Зберігається ЛИШЕ daily_kcal: цільова вага, дедлайн і тренування на тиждень не записуються (тул про це скаже). Без daily_kcal тул відмовляє, тож спершу з'ясуй або запропонуй число ккал.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        description: {
          type: "string",
          description: "Опис цілі вільним текстом",
        },
        target_weight_kg: {
          type: "number",
          description: "Цільова вага кг (опційно)",
        },
        target_date: {
          type: "string",
          description: "Дедлайн YYYY-MM-DD (опційно)",
        },
        daily_kcal: {
          type: "number",
          description:
            "Калорійна ціль/день. Обовʼязкова для збереження: сам тул її не рахує",
        },
        workouts_per_week: {
          type: "number",
          description: "Тренувань на тиждень (опційно)",
        },
      },
      required: ["description"],
    },
  },
  {
    name: "spending_trend",
    description:
      "Показати тренд витрат за період і порівняти з попереднім аналогічним періодом. Наприклад: 'який тренд витрат за місяць?'",
    input_schema: {
      type: "object",
      properties: {
        period_days: {
          type: "number",
          description: "Період аналізу в днях (default 30)",
        },
      },
    },
  },
  {
    name: "weight_chart",
    description:
      "Показати дані ваги за період у текстовому/табличному форматі для аналізу трендів.",
    input_schema: {
      type: "object",
      properties: {
        period_days: {
          type: "number",
          description: "Період в днях (default 30)",
        },
      },
    },
  },
  {
    name: "category_breakdown",
    description:
      "Розбивка витрат по категоріях за період. Показує суму і відсоток для кожної категорії.",
    input_schema: {
      type: "object",
      properties: {
        period_days: {
          type: "number",
          description: "Період в днях (default 30)",
        },
      },
    },
  },
  {
    name: "get_daily_series",
    description:
      "Вирівняні по днях ряди метрик з різних модулів + пораховані кодом рангові кореляції для кожної пари. ГОЛОВНИЙ інструмент для 'чи повʼязано / чи корелює / чи залежить X від Y' по БУДЬ-ЯКІЙ парі метрик, коли в парі НЕ звичка: 'чи повʼязані мої витрати з тренуваннями?', 'вага корелює з калоріями?', 'більше білка — більший обʼєм?', 'чи більше я їм, коли погано сплю?'. Обери 1-6 метрик; кореляції рахуються на днях, де обидві метрики мають дані. (Якщо в парі є звичка — habit_correlation.)",
    input_schema: {
      type: "object",
      properties: {
        metrics: {
          type: "array",
          items: {
            type: "string",
            enum: [
              "spending",
              "income",
              "kcal",
              "protein",
              "water",
              "workout_volume",
              "workouts",
              "weight",
              "wellbeing",
              "habit_rate",
              "sleep",
              "energy",
              "eating_out_spending",
              "alcohol_eve",
              "last_meal_eve",
            ],
          },
          description:
            "1-6 метрик. eating_out_spending: доставка й заклади; alcohol_eve: алкоголь напередодні; last_meal_eve: година останньої їжі напередодні; sleep: год; wellbeing (настрій), energy: 1-5; habit_rate: % звичок дня.",
        },
        habit_id: {
          type: "string",
          description:
            "Опційно — для habit_rate конкретної звички (100/0 по днях). Без нього — % по всіх активних звичках.",
        },
        date_from: {
          type: "string",
          description: "Початок діапазону YYYY-MM-DD (опційно).",
        },
        date_to: {
          type: "string",
          description:
            "Кінець діапазону YYYY-MM-DD (опційно, default сьогодні).",
        },
        fill: {
          type: "string",
          enum: ["zero", "null"],
          description:
            "Дні без запису в таблиці: zero (default) або null. На кореляції не впливає.",
        },
      },
      required: ["metrics"],
    },
  },
  {
    name: "detect_anomalies",
    description:
      "Виявити аномальні витрати — операції, які значно відрізняються від середнього. 'Чи є підозрілі витрати?'",
    input_schema: {
      type: "object",
      properties: {
        period_days: {
          type: "number",
          description: "Період аналізу в днях (default 30)",
        },
        threshold_multiplier: {
          type: "number",
          description:
            "Множник від середнього для визначення аномалії (default 3)",
        },
      },
    },
  },
  {
    name: "habit_trend",
    description:
      "Тренд виконання звичок за період: тижневий breakdown, чи покращується дисципліна.",
    input_schema: {
      type: "object",
      properties: {
        habit_id: {
          type: "string",
          description: "ID звички (опційно — якщо не вказано, по всіх)",
        },
        period_days: {
          type: "number",
          description: "Період в днях (default 30)",
        },
      },
    },
  },
  {
    name: "compare_weeks",
    description:
      "Порівняти два тижні по всіх модулях: витрати, вага, виконання звичок, калорії. Викликай коли користувач каже 'порівняй цей тиждень з минулим' або 'як я провів тиждень порівняно з попереднім'.",
    input_schema: {
      type: "object",
      properties: {
        week_a: {
          type: "string",
          description:
            "Тиждень A як YYYY-Www (наприклад 2026-W17). Default — поточний.",
        },
        week_b: {
          type: "string",
          description: "Тиждень B як YYYY-Www. Default — попередній.",
        },
        modules: {
          type: "array",
          items: {
            type: "string",
            enum: ["finyk", "fizruk", "routine", "nutrition"],
          },
          description: "Які модулі включити (default — всі 4).",
        },
      },
    },
  },
];
