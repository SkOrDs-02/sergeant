// Публічна поверхня пакета `@sergeant/routine-domain` — DOM-free
// бізнес-логіка Рутини, яку споживають `apps/web` і `apps/mobile`
// без платформних залежностей (`localStorage`, `window`, `document`).
//
// Phase 5 / PR 2:
//   - типи, константи, pure helpers для date-keys, schedule, streaks,
//     habit-order, habit-draft utils, completion-note composite key;
//   - pure storage-нормалізація (keys / defaultState / normalize / parse
//     / serialize / habit + completion нормалізатори) — платформні
//     адаптери обгортають це localStorage-ом чи MMKV;
//   - pure state reducers (`applyToggleHabitCompletion`, createHabit,
//     updateHabit, setPref, snapshot/restore, делеції тегів, тощо);
//   - pure Hub-calendar aggregator (`buildHubCalendarEvents`,
//     `countEventsByDate`, group-label константи) + pure Finyk
//     subscription events;
//   - pure reminder-schedule builder (`buildReminderSchedule`,
//     `reminderNotifyKey`, `isStaleNotifyKey`, `habitShouldNotifyNow`).

export * from "./types.js";
export * from "./constants.js";
export * from "./glyphs.js";
export * from "./dateKeys.js";
export * from "./completionNoteKey.js";
export * from "./habitOrder.js";
export * from "./schedule.js";
export * from "./weeklyTarget.js";
export * from "./streaks.js";
export * from "./flexibleWindowShare.js";
// Per-habit рядки для коротких зрізів статистики — доповнення до
// агрегованого хітмапа (`domain/heatmap`), не заміна.
export * from "./habitRangeRows.js";
// Хвиля 4 — гнучкий стрік: датовані паузи, пропуск із причиною,
// grace-бюджет. Старий `streakForHabit` лишається поруч, доки всі
// споживачі не перемкнені.
export * from "./flexStreak.js";
export * from "./streakAtRisk.js";
export * from "./streakAtRiskNotification.js";
export * from "./weeklyGoalStreak.js";
export * from "./quickStats.js";
export * from "./dayProgress.js";
export * from "./periodCompletion.js";
// OD-29, 2026-11-18: канонічний «найпослідовніший місяць» (Р-3 (а)),
// звички для «Зараз» на хабі (Р-2 (а)), ядро лічильника (Р-1 (а)) і
// правила автовідмітки (Р-1 (в)); два останні без персистенції.
export * from "./bestMonth.js";
export * from "./habitsForNow.js";
export * from "./counterHabit.js";
export * from "./counterFields.js";
export * from "./autoMark.js";
export * from "./drafts.js";
export * from "./storage.js";
export * from "./reducers.js";
// W1-ROUTINE-APPEND стадія 1 — append-only журнал відміток. Пишеться
// паралельно зі старим станом; читачів (fold) у цій стадії немає.
export * from "./completionEvents.js";
export * from "./foldCompletionEvents.js";
export * from "./calendarEvents.js";
export * from "./calendarGrid.js";
export * from "./reminders.js";
export * from "./domain/heatmap/index.js";
export * from "./domain/reminders/index.js";
