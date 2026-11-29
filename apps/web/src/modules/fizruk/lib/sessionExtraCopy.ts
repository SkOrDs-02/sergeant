/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Рядки, додані пачкою D2 (аудит UI сесії тренування 2026-11-29). Лежать
 * окремо від `uk.fizruk.ts`, бо той файл правив паралельний виконавець;
 * за нагоди їх варто перенести в каталог (`messages.fizruk.*`).
 */
export const sessionExtraCopy = {
  /** Діалог «Завершити зараз?»: підходи зі значеннями, але без ✓. */
  unmarked: {
    one: "{n} підхід без позначки не увійде в підсумок",
    few: "{n} підходи без позначки не увійдуть у підсумок",
    many: "{n} підходів без позначки не увійде в підсумок",
    markAll: "Позначити зробленими",
  },
  /** Порожнє тренування: основна дія в діалозі завершення. */
  emptyFinish: {
    hint: "У тренуванні нічого не записано. Видалити його, щоб воно не потрапило в історію?",
    delete: "Видалити тренування",
    finishAnyway: "Все одно завершити",
  },
  cardio: {
    minutesAria: "Тривалість, хвилини",
    secondsAria: "Тривалість, секунди",
    kmAria: "Дистанція в кілометрах",
    minPlaceholder: "хв",
    secPlaceholder: "с",
    kmPlaceholder: "км",
  },
  restPresetSaves: "Обране з меню зберігається як типовий час цієї вправи",
  /** Панель кроків під активним рядком підходу (фіча F1, 2026-11-29). */
  steppers: {
    groupAria: "Швидка зміна підходу",
    weightGroupAria: "Вага",
    repsGroupAria: "Повтори",
    addReps: "Додати 1 повторення",
    subReps: "Відняти 1 повторення",
    add: "Додати",
    sub: "Відняти",
  },
  /** Перехід до наступної вправи з дока сесії. */
  nextExercise: {
    label: "Далі:",
    aria: "Далі: перейти до вправи",
  },
} as const;

/** «кілограм» у потрібному відмінку для aria-підпису кроку ваги. */
export function kilogramsPhrase(value: number): string {
  const label = String(value).replace(".", ",");
  if (!Number.isInteger(value)) return `${label} кілограма`;
  const mod100 = value % 100;
  const mod10 = value % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${label} кілограмів`;
  if (mod10 === 1) return `${label} кілограм`;
  if (mod10 >= 2 && mod10 <= 4) return `${label} кілограми`;
  return `${label} кілограмів`;
}
