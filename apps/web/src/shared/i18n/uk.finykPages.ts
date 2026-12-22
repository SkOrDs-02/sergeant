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
} as const;
