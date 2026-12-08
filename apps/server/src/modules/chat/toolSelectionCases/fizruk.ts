/**
 * Кейси вибору інструментів - домен `fizruk`.
 *
 * Заповнюється так, щоб кожен інструмент домену був названий бодай в одному
 * `accept`; повноту стереже `toolCoverage.test.ts`.
 */

import type { ToolCase } from "./types.js";

export const FIZRUK_CASES: ToolCase[] = [
  {
    name: "план тренування на завтра",
    user: "Заплануй мені тренування на завтра о 18:00, груди і трицепс",
    accept: ["plan_workout"],
  },
  {
    name: "запис підходу",
    user: "Зробив жим лежачи 80 кг на 8 разів",
    accept: ["log_set"],
  },
  {
    // Зріз 7 спеки типу виміру: підхід на час, без повторень.
    name: "підхід на час (планка)",
    user: "Простояв у планці 60 секунд",
    accept: ["log_set"],
    expectArgs: { log_set: { duration_sec: 60 } },
  },
  {
    name: "підхід на дистанцію (біг)",
    user: "Пробіг 400 метрів",
    accept: ["log_set"],
    expectArgs: { log_set: { distance_m: 400 } },
  },
  {
    name: "початок тренування",
    user: "Починаю тренування",
    accept: ["start_workout"],
  },
  {
    name: "завершення тренування",
    user: "Все, закінчив тренування",
    accept: ["finish_workout"],
  },
  {
    name: "заміри тіла",
    user: "Заміряв себе: талія 82 см, груди 104 см, біцепс 36 см",
    accept: ["log_measurement"],
  },
  {
    // Чат не редагує дні програми (каталог вбудований): просить змінити день,
    // якого немає в тулах, лишається чесна відповідь без інструмента.
    name: "день програми тренувань (чат не вміє редагувати програму)",
    user: "Постав мені понеділок днем ніг: присідання, випади, жим ногами",
    accept: [],
    expectNoTool: true,
  },
  {
    name: "активувати програму",
    user: "Постав мені активною програму Push Pull Legs",
    accept: ["set_active_program", "list_fizruk_items"],
    turns: [
      {
        result:
          "Програми: Push Pull Legs (id:ppl) · 6 дн/тиждень, 8 тиж.; Full Body (id:fullbody) · 3 дн/тиждень, 8 тиж.. Активної програми немає.",
        accept: ["set_active_program"],
      },
    ],
    expectArgs: { set_active_program: { program_id: "ppl" } },
  },
  {
    name: "що сьогодні за програмою",
    user: "Що в мене сьогодні за програмою тренувань?",
    accept: ["list_fizruk_items"],
    expectArgs: { list_fizruk_items: { kind: "programs" } },
  },
  {
    name: "старт дня програми",
    user: "Почни сьогоднішнє тренування за моєю програмою",
    accept: ["start_workout", "list_fizruk_items"],
    turns: [
      {
        result:
          "Програми: Push Pull Legs (id:ppl) · 6 дн/тиждень, 8 тиж. · активна. Активна: «Push Pull Legs» (id:ppl). Сьогодні за програмою «Push» (день 1 з 6): Жим лежачи, Жим плечима.",
        accept: ["start_workout"],
      },
    ],
  },
  {
    name: "самопочуття зі сном",
    user: "Спав 6 годин, енергія на 3 з 5, настрій так собі",
    accept: ["log_wellbeing"],
  },
  {
    name: "швидкий запис ваги",
    user: "Важу 78.4 кг сьогодні вранці",
    accept: ["log_weight", "log_wellbeing", "log_measurement"],
  },
  {
    name: "порада щодо тренування",
    user: "Що мені потренувати сьогодні? Давно не робив спину",
    accept: ["suggest_workout"],
  },
  {
    name: "повтор минулого тренування",
    user: "Повтори моє останнє тренування сьогодні",
    accept: ["copy_workout"],
  },
  {
    name: "видалити тренування",
    user: "Видали вчорашнє тренування, я його запустив помилково",
    accept: ["delete_workout", "query_workouts"],
  },
  {
    name: "динаміка заміру тіла",
    user: "Як змінювалась моя талія за останній місяць?",
    accept: ["query_body_log"],
  },
  {
    name: "тренування заднім числом",
    user: "Вчора я зробив жим лежачи 3 підходи по 8 разів на 80 кг. Запиши",
    accept: ["log_workout"],
  },
  {
    name: "виправити підхід",
    user: "У вчорашньому жимі другий підхід був 85 кг, а не 80. Виправ",
    accept: ["edit_set", "query_workouts"],
    turns: [
      {
        result:
          "Тренування 2026-12-03 (id:w_1203, завершене): Жим лежачи (item:it_bp1): №1 80 кг × 8 повт; №2 80 кг × 8 повт; №3 80 кг × 8 повт",
        accept: ["edit_set"],
      },
    ],
    expectArgs: { edit_set: { workout_id: "w_1203", set_number: 2 } },
  },
  {
    name: "зберегти шаблон",
    user: "Збережи вчорашнє тренування як шаблон «Груди»",
    accept: ["save_workout_template", "query_workouts"],
    turns: [
      {
        result:
          "Тренувань: 1. Тренування 2026-07-29 (id:w_0729): Жим лежачи 3×8",
        accept: ["save_workout_template"],
      },
    ],
    expectArgs: { save_workout_template: { workout_id: "w_0729" } },
  },
  {
    name: "старт за шаблоном",
    user: "Почни тренування за моїм шаблоном «Груди»",
    accept: ["start_workout", "list_fizruk_items"],
    turns: [
      {
        result:
          "Шаблони (1):\n- Груди (id:tpl_chest) · 3 вправ: Жим, Розводка, Віджимання",
        accept: ["start_workout"],
      },
    ],
    expectArgs: { start_workout: { template_id: "tpl_chest" } },
  },
  {
    name: "позначити травму",
    user: "У мене розболілося ліве коліно, познач травму",
    accept: ["mark_injury"],
  },
  {
    name: "перелік травм",
    user: "Які в мене зараз активні травми?",
    accept: ["list_fizruk_items"],
  },
];
