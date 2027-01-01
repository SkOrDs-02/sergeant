/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Підписи сторінок Рутини після спрощення екранів (2026-12).
 */
export const routinePagesMessages = {
  /** «Звички»: перелік з відмітками за 30 днів, решта дій у картці звички. */
  habits: {
    emptyHeading: "Активні звички",
    fromStart: "від початку",
    scoreWindow: "за {days} днів",
    reorder: "Змінити порядок",
    reorderDone: "Готово",
    reorderHint: "Перетягни рядок або пересунь стрілками.",
    moveUp: "Вище: {name}",
    moveDown: "Нижче: {name}",
  },
  /** «Статистика»: підсумок зрізу й звички від найслабшої. */
  stats: {
    doneFor: "Виконано за {range}",
    counts: "{done} із {total} запланованих відміток",
    noMarks: "Позначок ще немає",
    noRate: "Відсотка за цей час ще немає",
    byHabit: "По звичках",
    weakestFirst: "від найслабшої",
    dots: "Квадратик на день, сьогодні праворуч. Контур: не заплановано.",
    dotSkipped: "Товстий контур: не зміг.",
    dotPause: "Пунктир: пауза.",
    ratio: "{done} із {total}",
  },
} as const;
