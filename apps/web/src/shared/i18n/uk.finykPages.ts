/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Підписи сторінок Фініка після спрощення екранів (2026-12). Окремим файлом,
 * бо `uk.finyk.ts` уперся в ліміт рядків.
 */
export const finykPagesMessages = {
  /** «План»: підсумок місяця, ліміти, підписки, цілі. */
  plan: {
    monthPlan: "План на місяць",
    left: "лишилося",
    leftUntil: "До кінця",
    over: "Понад план",
    noPlan: "Плану витрат ще немає",
    more: "ще",
    limits: "Ліміти",
    editLimit: "Редагувати ліміт",
    noSpend: "Витрат ще не було",
    pace: "за цим темпом буде",
    exhausted: "вичерпано",
    weekly: "щотижня",
    oneTime: "одноразово",
    totalSubs: "усього",
    subOne: "підписка",
    subFew: "підписки",
    subMany: "підписок",
    possibleOne: "ще {n} можлива",
    possibleFew: "ще {n} можливі",
    possibleMany: "ще {n} можливих",
    noSubs: "Підписок ще немає",
    goals: "Цілі накопичення",
    goalDetails: "Деталі цілі",
    topUp: "Поповнити",
  },
  /** «Аналіз»: підсумок періоду й один список категорій. */
  analysis: {
    spentFor: {
      week: "Витрати за тиждень",
      month: "Витрати за {month}",
      year: "Витрати за рік",
      range: "Витрати за період",
    },
    /** З чим порівнюємо, коли період завершився: «ніж за …». */
    baseFull: {
      week: "за попередній тиждень",
      month: "за {month}",
      year: "за попередній рік",
      range: "за попередній період",
    },
    /** Те саме для незавершеного періоду: ті самі дні. */
    baseSameDays: {
      week: "за ті самі дні попереднього тижня",
      month: "за ті самі дні {monthOf}",
      year: "за ті самі дні попереднього року",
      range: "за попередній період",
    },
    lessBy: "На {amount} менше, ніж {base}",
    moreBy: "На {amount} більше, ніж {base}",
    less: "Менше, ніж {base}",
    more: "Більше, ніж {base}",
    same: "Стільки ж, скільки {base}",
    difference: "Різниця",
    categories: "Куди пішли гроші",
    tickHint: "Риска показує витрати {base}",
    rowLess: "на {amount} менше",
    rowMore: "на {amount} більше",
    rowSame: "так само",
    rowNew: "тоді не було",
    allCategories: "Усі {n}",
  },
} as const;
