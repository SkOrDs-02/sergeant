/**
 * Кейси вибору інструментів - домен `routine`.
 *
 * Заповнюється так, щоб кожен інструмент домену був названий бодай в одному
 * `accept`; повноту стереже `toolCoverage.test.ts`.
 */

import type { ToolCase } from "./types.js";

export const ROUTINE_CASES: ToolCase[] = [
  {
    name: "нагадування по звичці",
    user: "Постав нагадування на звичку пити воду о 9 ранку",
    accept: ["create_reminder", "edit_habit"],
    // «Склянка води зранку» це hab_water з блоку ДАНІ, час у HH:MM.
    expectArgs: { create_reminder: { habit_id: "hab_water", time: "09:00" } },
  },
  {
    // Звички «бігати» немає в блоці ДАНІ, тож розвідка перед архівацією -
    // правильний хід. Другий хід перевіряє те, чого одноходовий стенд не міг:
    // чи візьме модель `hab_run` із результату, замість вигадати свій id.
    name: "архівація звички",
    user: "Прибери зі списку звичку бігати, я більше не бігаю",
    accept: ["archive_habit", "query_habits"],
    turns: [
      {
        result:
          "Звички: hab_morning «Ранкова зарядка», hab_water «Склянка води зранку», hab_reading «Читання 20 хвилин», hab_run «Біг» (активна, 3 рази на тиждень).",
        accept: ["archive_habit"],
      },
    ],
  },
  {
    name: "разова подія в календарі",
    user: "Додай у календар день народження мами 15 вересня",
    accept: ["add_calendar_event", "create_habit"],
    // Найближче 15 вересня від 2026-07-30 це 2026-09-15, не наступний рік.
    expectArgs: { add_calendar_event: { date: "2026-09-15" } },
  },
  {
    name: "редагування звички",
    user: "Зміни назву звички 'зарядка' на 'ранкова розтяжка'",
    accept: ["edit_habit"],
  },
  {
    name: "порядок звичок",
    // AI-CONTEXT: до 2026-11-19 переставлялись «медитація» і «сон», яких у
    // блоці [Звички] немає; модель чесно йшла їх шукати (`query_habits`) і
    // отримувала промах. Тепер звички з ДАНИХ.
    user: "Зроби так, щоб читання було першим у списку звичок, а ранкова зарядка останньою",
    accept: ["reorder_habits"],
  },
  {
    name: "статистика по звичці",
    user: "Покажи детально як у мене з медитацією за останній місяць, скільки пропусків",
    accept: ["habit_stats", "query_habits"],
  },
  {
    name: "виставити дні тижня",
    // AI-CONTEXT: до 2026-11-19 людина казала «Тренування хочу робити тільки
    // в понеділок, середу і пʼятницю», а звички «Тренування» в ДАНИХ немає;
    // модель чесно записувала це як уподобання (`remember`) і отримувала
    // промах. Тепер розклад для звички з блоку [Звички].
    user: "Ранкову зарядку хочу робити тільки в понеділок, середу і пʼятницю",
    accept: ["set_habit_schedule", "create_habit", "edit_habit"],
    expectArgs: { set_habit_schedule: { habit_id: "hab_morning" } },
  },
  {
    name: "планова пауза звички",
    user: "Я їду у відпустку з 5 по 15 вересня, постав медитацію на паузу на цей час",
    accept: ["pause_habit", "query_habits"],
    // Межі відпустки однозначні, рік береться найближчий від 2026-07-30.
    expectArgs: { pause_habit: { from: "2026-09-05", to: "2026-09-15" } },
    turns: [
      {
        result:
          "Звички: hab_morning «Ранкова зарядка», hab_water «Склянка води зранку», hab_reading «Читання 20 хвилин», hab_meditation «Медитація» (активна, щоденна).",
        accept: ["pause_habit"],
      },
    ],
  },
  {
    name: "звʼязок звички з витратами",
    user: "Чи менше я витрачаю в дні, коли роблю ранкову зарядку?",
    accept: ["habit_correlation"],
  },
  {
    name: "видалити звичку",
    user: "Видали звичку «Читання 20 хвилин» остаточно, разом з історією",
    accept: ["delete_habit"],
    expectArgs: { delete_habit: { habit_id: "hab_reading" } },
  },
  {
    name: "не зміг через хворобу",
    user: "Сьогодні не зміг зробити зарядку, захворів",
    accept: ["skip_habit"],
    expectArgs: { skip_habit: { habit_id: "hab_morning" } },
  },
  {
    name: "нотатка до звички",
    user: "Допиши до сьогоднішнього читання нотатку: дочитав розділ про сон",
    accept: ["add_habit_note"],
    expectArgs: { add_habit_note: { habit_id: "hab_reading" } },
  },
  {
    name: "прибрати нагадування",
    user: "Прибери нагадування о 9:00 зі звички пити воду",
    accept: ["remove_reminder"],
    expectArgs: { remove_reminder: { habit_id: "hab_water", time: "09:00" } },
  },
  {
    name: "познач усе на сьогодні",
    user: "Я сьогодні все зробив, познач усі звички на сьогодні",
    accept: ["mark_all_habits_done"],
  },
  {
    name: "категорія звички",
    user: "Постав звичці «Читання 20 хвилин» категорію «Розвиток»",
    accept: ["edit_habit"],
    expectArgs: {
      edit_habit: { habit_id: "hab_reading", category: "Розвиток" },
    },
  },
  {
    name: "теги звички",
    user: "Додай ранковій зарядці тег «ранок»",
    accept: ["edit_habit"],
    expectArgs: { edit_habit: { habit_id: "hab_morning" } },
  },
];
