/**
 * «Серія під загрозою» — pure.
 *
 * AI-CONTEXT: канон `routine.md` §4 — серія мʼяка: мовчазний пропуск прощає
 * заморозка (1 на старті, +1 за 7 виконаних днів, стеля 4), а два мовчазні
 * пропуски поспіль не прощаються ніколи. Тому лякати людину «серія обірветься»
 * чесно лише тоді, коли сьогоднішній мовчазний пропуск її справді обірве.
 * Якщо заморозка є і вчора не пропущено, продукт сам каже людині, що пропуск
 * прощається, і нагадування було б нечесним.
 *
 * Правила grace тут НЕ дублюються. Відповідь дає сам `flexibleStreakBreakdown`:
 * ми питаємо його про серію станом на ЗАВТРА. Тоді сьогоднішній порожній день
 * для нього «вчорашній мовчазний пропуск» і проходить через ті самі гілки
 * (бюджет, правило «два поспіль»). Якщо число виконаних днів серії від цього
 * зменшується, значить пропуск сьогодні серію обірве (повністю чи частково).
 *
 * Ніяких побічних ефектів і жодного читання годинника: `todayKey` приходить
 * ззовні (день ПРИСТРОЮ, ADR-0078).
 */

import { dateKeyMinusDays } from "./dateKeys.js";
import { flexibleStreakBreakdown } from "./flexStreak.js";
import { habitCountsTowardMetrics, habitScheduledOnDate } from "./schedule.js";
import type { Habit, HabitSkip, RoutinePrefs } from "./types.js";
import { isFlexibleHabit } from "./weeklyTarget.js";

/** Мінімальна серія, за якої є що втрачати і про що попереджати. */
export const STREAK_AT_RISK_MIN_DAYS = 3;

/**
 * Година за годинником ПРИСТРОЮ, з якої попереджаємо (раз на день).
 * Та сама межа «вечора», що в `useTodoEveningInsight`.
 */
export const STREAK_AT_RISK_HOUR = 20;

/** `HH:MM` тієї самої години, у форматі хвилинного тіка нагадувань. */
export const STREAK_AT_RISK_HM = `${String(STREAK_AT_RISK_HOUR).padStart(2, "0")}:00`;

/** Одна звичка, чия серія сьогодні під загрозою. */
export interface StreakAtRisk {
  habitId: string;
  name: string;
  /** Поточна серія (виконані дні), яку втратимо. */
  streakDays: number;
}

/** Мінімальний зріз стану, потрібний вибірці. */
export interface StreakAtRiskState {
  habits: Habit[];
  completions: Record<string, string[]>;
  skips?: Record<string, Record<string, HabitSkip>> | undefined;
}

/**
 * Звички, чия серія обірветься, якщо сьогодні лишити день без відмітки.
 * Найдовша серія першою; за рівності порядок звичок збережено.
 */
export function selectStreaksAtRisk(
  state: StreakAtRiskState,
  todayKey: string,
): StreakAtRisk[] {
  const tomorrowKey = dateKeyMinusDays(todayKey, -1);
  const out: StreakAtRisk[] = [];
  for (const habit of state.habits) {
    if (habit.archived) continue;
    // Гнучка «N разів на тиждень» міряється тижнями, `once` без серії.
    if (isFlexibleHabit(habit)) continue;
    if (!habitCountsTowardMetrics(habit)) continue;
    // Запланована сьогодні; пауза (датована і легасі) діє від сьогодні.
    if (!habitScheduledOnDate(habit, todayKey, { pausedFrom: todayKey })) {
      continue;
    }
    const done = state.completions[habit.id] ?? [];
    if (done.includes(todayKey)) continue;
    // «Не зміг» — свідома заява, не пропуск: серія не обривається.
    const skipsForHabit = state.skips?.[habit.id];
    if (skipsForHabit?.[todayKey]) continue;

    const now = flexibleStreakBreakdown(habit, done, todayKey, {
      skipsForHabit,
    });
    if (now.days < STREAK_AT_RISK_MIN_DAYS) continue;

    // Той самий рахунок, але сьогодні вже «вчора без відмітки».
    const ifMissed = flexibleStreakBreakdown(habit, done, tomorrowKey, {
      skipsForHabit,
    });
    if (ifMissed.days >= now.days) continue;

    out.push({ habitId: habit.id, name: habit.name, streakDays: now.days });
  }
  return out.sort((a, b) => b.streakDays - a.streakDays);
}

/**
 * Чи ввімкнено окремий тумблер «Попереджати, коли серія під загрозою».
 * Дефолт `true` (відсутнє значення = увімкнено); діє лише під головним
 * `routineRemindersEnabled`, який лишається opt-in.
 */
export function isStreakAtRiskAlertEnabled(
  prefs: RoutinePrefs | undefined,
): boolean {
  return prefs?.routineStreakAtRiskEnabled !== false;
}

/**
 * Чи діє попередження фактично: головний opt-in нагадувань (дефолт `false`,
 * канон §9) І власний тумблер. Дозвіл браузера перевіряє викликач.
 */
export function isStreakAtRiskAlertActive(
  prefs: RoutinePrefs | undefined,
): boolean {
  return (
    prefs?.routineRemindersEnabled === true && isStreakAtRiskAlertEnabled(prefs)
  );
}
