/** @status Active */

/**
 * Фізрук: тижні програми (спека
 * `docs/work/specs/fizruk-warmup-notes-program-weeks.md`, § 3). Окремий файл
 * каталогу через `max-lines: 600`; спредиться через `uk.fizrukSession.ts`.
 */
export const fizrukProgramWeekMessages = {
  programWeek: {
    /** Після «·» і на початку рядка: регістр задає місце. */
    inline: "тиждень {n} з {total}",
    title: "Тиждень {n} з {total}",
    lighterInline: "легший тиждень",
    offer:
      "Чотири тижні позаду. Легший тиждень дає тілу відпочити: вага та сама, підходів менше.",
    lighter: "Легший тиждень",
    normal: "Звичайний тиждень",
    finished: "Програму пройдено",
    workouts: { one: "тренування", few: "тренування", many: "тренувань" },
    was: "було",
    became: "стало",
    again: "Пройти ще раз",
    other: "Обрати іншу",
    restart: "Почати спочатку",
    restartTitle: "Скинути тижні програми?",
    restartDescription:
      "Відлік тижнів піде з першого. Записані тренування лишаться.",
    restartCancel: "Скасувати",
  },
};
