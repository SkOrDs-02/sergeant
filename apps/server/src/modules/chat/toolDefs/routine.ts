import type { AnthropicTool } from "./types.js";

/**
 * Опис `habit_id` для інструментів, що беруть звичку не з [Рутина сьогодні].
 *
 * AI-CONTEXT: голе «ID звички» стенд 2026-11-18 на `--reasoning=low` ловив
 * на id, складеному з назви (`hab_running`, `run`, `біг`): звички «Біг» у
 * блоці ДАНІ немає, і модель пропускала `query_habits`. Підказка стоїть у
 * самому полі, бо саме там модель вирішує, що підставити.
 */
const HABIT_ID_DESCRIPTION =
  "ID звички дослівно з ДАНІ чи з результату query_habits. Назва звички не є id; звички немає в ДАНІ, спершу query_habits.";

export const ROUTINE_TOOLS: AnthropicTool[] = [
  {
    name: "mark_habit_done",
    description:
      "Відмітити звичку виконаною сьогодні (або на дату) — звичайний шлях «я це зробив». ID звички з блоку [Рутина сьогодні].",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        habit_id: {
          type: "string",
          description: "ID звички (id:... з блоку [Рутина сьогодні])",
        },
        date: {
          type: "string",
          description: "Дата YYYY-MM-DD (опційно, за замовчуванням — сьогодні)",
        },
      },
      required: ["habit_id"],
    },
  },
  {
    name: "create_habit",
    description:
      "Створити нову звичку в модулі Рутина. Використовуй коли користувач просить додати / завести / почати нову звичку (напр. 'додай звичку пити воду', 'заведи пробіжку щопонеділка').",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Назва звички" },
        emoji: {
          type: "string",
          description:
            "Іконка звички (опційно, за замовчуванням 'check'). Одне зі значень: check, target, flame, award, sparkles, lightbulb, droplet, run, dumbbell, activity, heart, scale, utensils, egg, coffee, leaf, shopping-cart, package, brain, book-open, pen, monitor, camera, file-text, clock, bell, calendar-check, moon, sun, home, briefcase, truck, piggy-bank, shield, tool, message-circle. Емодзі теж приймається — клієнт сам підбере найближчу іконку.",
        },
        recurrence: {
          type: "string",
          description:
            "Регулярність: 'daily' (щодня), 'weekdays' (будні), 'weekly' (у конкретні дні тижня), 'monthly' (щомісяця). За замовчуванням — 'daily'.",
        },
        weekdays: {
          type: "array",
          description:
            "Для recurrence='weekly': номери днів 0-6, тиждень починається з понеділка (0 — понеділок, 1 — вівторок, …, 6 — неділя). Узгоджено з set_habit_schedule. Опційно.",
          items: { type: "number" },
        },
        time_of_day: {
          type: "string",
          description: "Час доби HH:MM (опційно, напр. '08:00')",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "create_reminder",
    description:
      "Додати щоденний час нагадування HH:MM до звички у Рутині. Разове нагадування з датою це set_one_time_reminder. ID звички — з блоку [Рутина сьогодні]. Ідемпотентно: якщо такий час вже є — не дублюється.",
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
        time: { type: "string", description: "Час HH:MM (напр. '08:00')" },
      },
      required: ["habit_id", "time"],
    },
  },
  {
    name: "complete_habit_for_date",
    description:
      "Для минулої дати або зняття відмітки: позначити чи зняти виконання звички на дату YYYY-MM-DD. completed=false знімає; default=true.",
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
        date: { type: "string", description: "Дата YYYY-MM-DD" },
        completed: {
          type: "boolean",
          description: "true=позначити, false=зняти (default true)",
        },
      },
      required: ["habit_id", "date"],
    },
  },
  {
    name: "archive_habit",
    description:
      "Заархівувати звичку (прибрати зі списку активних) або повернути з архіву. Ідемпотентно.",
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
        archived: {
          type: "boolean",
          description: "true=заархівувати (default), false=повернути з архіву",
        },
      },
      required: ["habit_id"],
    },
  },
  {
    name: "add_calendar_event",
    description:
      "Додати разову подію в календар Рутини (реалізовано як звичка recurrence='once' на одну дату). Для зустрічі чи ДН у календарі, без пуша. Пуш у момент це set_one_time_reminder.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Назва події" },
        date: { type: "string", description: "Дата YYYY-MM-DD" },
        time: { type: "string", description: "Час HH:MM (опційно)" },
        emoji: {
          type: "string",
          description:
            "Іконка події (опційно, за замовчуванням 'calendar-check'). Той самий словник, що й у create_habit.",
        },
      },
      required: ["name", "date"],
    },
  },
  {
    name: "edit_habit",
    description:
      "Редагувати існуючу звичку: назву, іконку, розклад, час доби, «N разів на тиждень», категорію, теги. Передавати лише ті поля, які змінюються.",
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
        name: { type: "string", description: "Нова назва (опційно)" },
        emoji: {
          type: "string",
          description:
            "Нова іконка (опційно). Той самий словник, що й у create_habit.",
        },
        recurrence: {
          type: "string",
          description:
            "Нова регулярність: daily/weekdays/weekly/monthly (опційно)",
        },
        weekdays: {
          type: "array",
          description:
            "Нові дні тижня 0-6 для weekly, тиждень починається з понеділка (0 — понеділок, 1 — вівторок, …, 6 — неділя). Узгоджено з set_habit_schedule. Опційно.",
          items: { type: "number" },
        },
        time_of_day: {
          type: "string",
          description: "Новий час доби HH:MM (опційно)",
        },
        weekly_target: {
          type: "number",
          description:
            "Скільки разів на тиждень, ціле 1-7 (опційно): робить звичку гнучкою, діє з наступного понеділка",
        },
        category: {
          type: "string",
          description:
            "Категорія звички за назвою (опційно); нової назви створює категорію, порожній рядок знімає",
        },
        tags: {
          type: "array",
          description:
            "Повний список тегів за назвами (опційно); нові створюються, [] знімає всі",
          items: { type: "string" },
        },
      },
      required: ["habit_id"],
    },
  },
  {
    name: "reorder_habits",
    description:
      "Змінити порядок відображення звичок. Передати масив ID у бажаному порядку.",
    input_schema: {
      type: "object",
      properties: {
        habit_ids: {
          type: "array",
          description: "Масив ID звичок у бажаному порядку",
          items: { type: "string" },
        },
      },
      required: ["habit_ids"],
    },
  },
  {
    name: "habit_stats",
    description:
      "Показати детальну статистику по конкретній звичці: серія, % виконання, пропуски за останні N днів.",
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
        period_days: {
          type: "number",
          description: "Період аналізу в днях (default 30)",
        },
      },
      required: ["habit_id"],
    },
  },
  {
    name: "set_habit_schedule",
    description:
      "Виставити точні дні тижня для звички (recurrence='weekly'). Передавай дні англ. ('mon','tue','wed','thu','fri','sat','sun') або укр. коротко ('пн','вт','ср','чт','пт','сб','нд'). Регістр і порядок не важливі. Приклад: 'тренування пн/ср/пт' → days=['mon','wed','fri'].",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
        days: {
          type: "array",
          description:
            "Дні тижня: англ. ('mon','tue',…,'sun') або укр. ('пн','вт','ср','чт','пт','сб','нд').",
          items: { type: "string" },
        },
      },
      required: ["habit_id", "days"],
    },
  },
  {
    name: "pause_habit",
    description:
      "Заявити ПЛАНОВАНУ паузу звички датованим інтервалом (або повернути з паузи). Дні паузи випадають із розкладу: вони не рахуються пропусками і не ламають серію. Не видаляє і не архівує — історія виконань зберігається. Без `from` пауза починається сьогодні; без `to` діє, поки її не знято. Повернення закриває інтервал учорашнім днем — дні, що вже минули на паузі, лишаються паузою. Ідемпотентно: повторний виклик на той самий діапазон — no-op.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
        paused: {
          type: "boolean",
          description:
            "true=поставити на паузу (default), false=повернути з паузи",
        },
        from: {
          type: "string",
          // ADR-0078: відмітки звичок лежать під днями ПРИСТРОЮ, і виконавець
          // (`routineActions.ts`, `anchoredCompletionBounds`) рахує паузу так
          // само. До 2026-11-18 тут стояло «(Europe/Kyiv)».
          description:
            "Перший день паузи, YYYY-MM-DD за календарем пристрою людини. Для паузи «з сьогодні» передай сьогоднішню дату явно.",
        },
        to: {
          type: "string",
          description:
            "Останній день паузи включно, YYYY-MM-DD. Пропусти для паузи без заявленої дати кінця.",
        },
      },
      // `from` обовʼязковий навмисно: канон §4 говорить про ПЛАНОВАНУ паузу,
      // і явна дата початку — це саме те, що робить її планованою. Заразом це
      // тримає strict-grammar-бюджет: кожен optional-параметр коштує гілку в
      // граматиці (`strict-normalize.test.ts`).
      required: ["habit_id", "from"],
    },
  },
  {
    name: "delete_habit",
    description:
      "Видалити звичку разом з усією історією відміток. Лише коли людина просить саме видалити; прибрати зі списку без втрати історії — archive_habit.",
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
      },
      required: ["habit_id"],
    },
  },
  {
    name: "skip_habit",
    description:
      "Позначити день «не зміг» з причиною (не провал, серію не ламає) або зняти таку позначку (clear=true). Без date — сьогодні.",
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
        date: {
          type: "string",
          description: "День YYYY-MM-DD за календарем пристрою (опційно)",
        },
        reason: {
          type: "string",
          enum: ["sick", "travel", "busy", "rest", "other"],
          description: "Причина (опційно, default other)",
        },
        clear: {
          type: "boolean",
          description: "true=зняти позначку «не зміг»",
        },
      },
      required: ["habit_id"],
    },
  },
  {
    name: "add_habit_note",
    description:
      "Дописати нотатку до дня звички («як пройшло»). Без date — сьогодні. Нова нотатка замінює попередню за цей день.",
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
        date: {
          type: "string",
          description: "День YYYY-MM-DD за календарем пристрою (опційно)",
        },
        note: { type: "string", description: "Текст нотатки, до 500 символів" },
      },
      required: ["habit_id", "note"],
    },
  },
  {
    name: "remove_reminder",
    description:
      "Прибрати час нагадування HH:MM зі звички. Разове нагадування скасовує one_time_reminders.",
    input_schema: {
      type: "object",
      properties: {
        habit_id: { type: "string", description: HABIT_ID_DESCRIPTION },
        time: { type: "string", description: "Час HH:MM, який прибрати" },
      },
      required: ["habit_id", "time"],
    },
  },
  {
    name: "mark_all_habits_done",
    description:
      "Відмітити виконаними ВСІ заплановані на сьогодні й ще не виконані звички за один виклик. Для 'познач усе на сьогодні'. Одну звичку відмічає mark_habit_done.",
    input_schema: { type: "object", properties: {} },
  },
];
