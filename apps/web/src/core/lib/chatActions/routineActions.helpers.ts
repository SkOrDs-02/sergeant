/**
 * Last validated: 2026-11-18
 * Status: Active
 *
 * Хелпери `routineActions.ts`, винесені за Hard Rule #18 (600 рядків):
 * нормалізація вхідних даних від моделі (дні тижня, `id:`-префікси, ключі
 * дат) і константи тижня.
 */

import {
  calcRoutinePeriodCompletion,
  dateKeyMinusDays,
  habitCompletionRate,
  isFlexibleHabit,
  roundedCompletionCounts,
  type Habit,
  type HabitSkip,
} from "@sergeant/routine-domain";
import { parseKyivDate } from "@shared/lib/time/kyivTime";
import { deviceDayKey, formatNumberUk } from "@sergeant/shared";

// Mon-first 0..6 — matches `@sergeant/routine-domain` `isoWeekdayFromDateKey`
// and `WEEKDAY_LABELS`. Both English short names and Ukrainian short names
// are accepted from the LLM tool input.
export const DAY_NAME_TO_INDEX: Readonly<Record<string, number>> = {
  mon: 0,
  tue: 1,
  wed: 2,
  thu: 3,
  fri: 4,
  sat: 5,
  sun: 6,
  пн: 0,
  вт: 1,
  ср: 2,
  чт: 3,
  пт: 4,
  сб: 5,
  нд: 6,
};

export const WEEKDAY_LABEL_UK: readonly string[] = [
  "Пн",
  "Вт",
  "Ср",
  "Чт",
  "Пт",
  "Сб",
  "Нд",
];

export function normalizeDayToken(token: unknown): number | null {
  if (typeof token !== "string") return null;
  const key = token.trim().toLowerCase();
  if (!key) return null;
  const idx = DAY_NAME_TO_INDEX[key];
  return typeof idx === "number" ? idx : null;
}

/**
 * Normalize a habit id from LLM tool input. The model frequently echoes ids
 * with an `id:` prefix because list/query results elsewhere render entities as
 * `Name (id:hab-…)`. Strip that prefix (and whitespace) so the id matches the
 * canonical `habit.id`. Without this, completion writes land under a phantom
 * key and never surface in the module (QA D-005).
 */
export function normalizeHabitId(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .replace(/^id:\s*/i, "")
    .trim();
}

/**
 * Гейт на `YYYY-MM-DD` — модель інколи шле «завтра» словами. Календарно
 * неможлива дата (2026-02-30) теж відсіюється: `parseDateKey` перекотив би
 * її на березень, а once-подія з такою `endDate` не показується ніколи.
 */
export function isDateKey(v: unknown): v is string {
  return typeof v === "string" && parseKyivDate(v) !== null;
}

/**
 * `H:MM`/`HH:MM` → `HH:MM`, або `null` на неможливому часі: sweep нагадувань
 * порівнює рядок із київським `HH:MM`, тож «24:00» не спрацювало б ніколи.
 */
export function normalizeTimeOfDay(v: unknown): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? "").trim());
  const hours = Number(m?.[1]);
  const minutes = Number(m?.[2]);
  if (!m || hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * Текст `habit_trend`: тижневі відсотки по всіх обраних звичках і, коли
 * звичок кілька, розбивка по кожній. Без розбивки модель на питання «яка
 * звичка тягне вниз» не мала з чого відповісти, і синтез повертав порожній
 * текст (живий прогін 2026-09-28).
 */
export function habitTrendText(
  habits: readonly Habit[],
  completions: Readonly<Record<string, string[] | undefined>>,
  days: number,
  now: number,
  skips?: Record<string, Record<string, HabitSkip>>,
): string {
  // П-18 (А), 2026-11-18: тиждень рахується тим самим знаменником, що
  // модуль (`calcRoutinePeriodCompletion`): заплановані дні без днів «не
  // зміг». Раніше тут стояло плоске «звички × дні».
  // ADR-0078 (2026-11-18): тижні рахуються від дня ПРИСТРОЮ, бо відмітки
  // лежать під його ключами; київський день після київської півночі вже
  // завтрашній, і сьогоднішня відмітка випадала з вікна.
  const todayKey = deviceDayKey(now);
  const safeCompletions: Record<string, string[]> = {};
  for (const [id, list] of Object.entries(completions)) {
    if (list) safeCompletions[id] = list;
  }
  const weeklyData: number[] = [];
  for (let w = 0; w < Math.ceil(days / 7); w++) {
    const weekKeys: string[] = [];
    for (let d = 0; d < 7; d++) {
      const dayOffset = w * 7 + d;
      if (dayOffset >= days) break;
      weekKeys.push(dateKeyMinusDays(todayKey, dayOffset));
    }
    const week = calcRoutinePeriodCompletion(
      habits,
      safeCompletions,
      weekKeys,
      {
        pausedFrom: todayKey,
        skips,
      },
    );
    weeklyData.push(week.pct);
  }
  weeklyData.reverse();
  const parts = [
    `Тренд звичок за ${days} днів (${habits.length} звичок):`,
    ...weeklyData.map(
      (pct, i) => `  Тиждень ${i + 1}: ${formatNumberUk(pct)}%`,
    ),
  ];
  const first = weeklyData[0];
  const last = weeklyData[weeklyData.length - 1];
  if (weeklyData.length >= 2 && first !== undefined && last !== undefined) {
    const trend =
      last > first
        ? "покращується"
        : last < first
          ? "погіршується"
          : "стабільно";
    parts.push(
      `Тренд: ${trend} (${formatNumberUk(first)}% → ${formatNumberUk(last)}%)`,
    );
  }
  if (habits.length > 1) {
    const startKey = dateKeyMinusDays(todayKey, days - 1);
    parts.push("По звичках:");
    for (const h of habits) {
      const exact = habitCompletionRate(
        h,
        completions[h.id],
        startKey,
        todayKey,
        { skips: skips?.[h.id], pausedFrom: todayKey },
      );
      const pct =
        exact.scheduled > 0
          ? Math.round((exact.completed / exact.scheduled) * 100)
          : 0;
      // Лічильник цілий, відсоток із точних значень (v27, гнучкі звички).
      const { completed, scheduled } = roundedCompletionCounts(
        exact.completed,
        exact.scheduled,
      );
      // Гнучка звичка: лише відсоток (дробовий знаменник, рішення 2026-11-29).
      parts.push(
        isFlexibleHabit(h)
          ? `  ${h.name || h.id}: ${formatNumberUk(pct)}%`
          : `  ${h.name || h.id}: ${completed}/${scheduled} (${formatNumberUk(pct)}%)`,
      );
    }
  }
  return parts.join("\n");
}
