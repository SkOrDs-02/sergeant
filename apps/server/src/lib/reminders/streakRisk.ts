/**
 * Чиста логіка push «Серія під загрозою»: вікно доби, вікно історії,
 * потреба в повній історії, виключення звичок із власним нагадуванням.
 *
 * Без БД і без пушу, як і сусідні `./due.ts` та `./budget.ts`; побічні ефекти
 * живуть у `./streakRiskSweep.ts`.
 *
 * ── Скільки історії читати ──────────────────────────────────────────────
 *
 * Серія (`flexibleStreakBreakdown`) іде від сьогодні назад до першого
 * ТВЕРДОГО обриву: два мовчазні пропуски запланованих днів поспіль. Бюджет
 * заморозок залежить від числа виконаних днів у серії (1 + 1 за кожні 7,
 * стеля 4), тож обірвана на обрізаній історії серія дає ту саму відповідь,
 * що й на повній, тільки коли твердий обрив лежить ВСЕРЕДИНІ прочитаного
 * вікна: тоді список днів до нього збігається з повним, і далі все
 * детерміноване. Якщо ж прохід доходить до краю вікна без обриву, старіша
 * історія може змінити і бюджет, і те, чи сьогоднішній пропуск обірве серію
 * (приклад: четверта заморозка вже витрачена за межею вікна).
 *
 * Тому два рівні:
 *  1. Усім звичкам читаємо `STREAK_RISK_LOOKBACK_DAYS` днів (одним запитом);
 *  2. Звичці, чия серія могла дійти до краю вікна, дочитуємо ВСЮ історію
 *     (другий запит, лише для таких звичок). «Могла дійти» зі запасом
 *     (`needsFullHistory`): є активність (відмітка, «не зміг», пауза) у
 *     першому `EDGE_SLACK_DAYS` вікна І у останніх `EDGE_SLACK_DAYS` днів.
 *     Якщо активності в одному з країв нема, між сьогодні й краєм лежать
 *     щонайменше два запланованих порожніх дні поспіль (70 днів вміщують
 *     ≥ 2 заплановані дні навіть для monthly), тобто обрив у вікні.
 *
 * Число днів серії в тексті від цього теж точне: воно береться з того самого
 * розрахунку, що й на клієнті.
 */

import {
  STREAK_AT_RISK_HM,
  dateKeyMinusDays,
  habitCountsTowardMetrics,
  habitScheduledOnDate,
  isFlexibleHabit,
  normalizeReminderTimes,
  reminderNotifyKey,
  selectStreaksAtRisk,
  type Habit,
  type HabitSkip,
  type StreakAtRisk,
} from "@sergeant/routine-domain";

import { hmToMinute } from "./time.js";

/** Скільки днів історії читає перший рівень. */
export const STREAK_RISK_LOOKBACK_DAYS = 120;

/** Ширина країв вікна, у яких шукаємо активність для `needsFullHistory`. */
export const EDGE_SLACK_DAYS = 70;

/** Остання хвилина вікна довибору (хвилина 20:00 пропущена: рестарт, збій). */
export const STREAK_RISK_WINDOW_END_HM = "20:15";

/** Скільки хвилин назад власне нагадування звички ще вважається «щойно». */
export const OWN_REMINDER_RECENT_MIN = 30;

/** Чи лежить `hm` людини у вікні від 20:00 до 20:15 включно. */
export function inStreakRiskWindow(hm: string): boolean {
  return hm >= STREAK_AT_RISK_HM && hm <= STREAK_RISK_WINDOW_END_HM;
}

/** Перший день вікна читання історії для доби `todayKey`. */
export function lookbackStartKey(todayKey: string): string {
  return dateKeyMinusDays(todayKey, STREAK_RISK_LOOKBACK_DAYS);
}

/** Історія однієї людини, з якої рахується вибірка. */
export interface UserStreakHistory {
  /** День ПРИСТРОЮ людини (`clocks.of(user).dayKey`). */
  todayKey: string;
  habits: Habit[];
  /** `habitId -> дні виконання`. */
  completions: Record<string, string[]>;
  /** `habitId -> dateKey -> пропуск`. */
  skips: Record<string, Record<string, HabitSkip>>;
}

/** Повна історія окремих звичок (результат другого запиту). */
export interface FullHistory {
  completions: Record<string, string[]>;
  skips: Record<string, Record<string, HabitSkip>>;
}

/** Чи міг би `selectStreaksAtRisk` узагалі розглядати звичку сьогодні. */
function eligibleToday(
  habit: Habit,
  done: readonly string[],
  skipsForHabit: Record<string, HabitSkip> | undefined,
  todayKey: string,
): boolean {
  if (habit.archived) return false;
  if (isFlexibleHabit(habit)) return false;
  if (!habitCountsTowardMetrics(habit)) return false;
  if (!habitScheduledOnDate(habit, todayKey, { pausedFrom: todayKey })) {
    return false;
  }
  if (done.includes(todayKey)) return false;
  if (skipsForHabit?.[todayKey]) return false;
  return true;
}

function pauseOverlaps(habit: Habit, from: string, to: string): boolean {
  for (const iv of habit.pauseIntervals ?? []) {
    if (!iv || typeof iv.from !== "string") continue;
    const end = iv.to ?? "9999-12-31";
    if (iv.from <= to && end >= from) return true;
  }
  return false;
}

/**
 * Чи треба для цієї звички дочитати повну історію (див. шапку файла).
 * Свідомо з запасом: хибне «так» коштує зайвого рядка запиту, хибне «ні»
 * дало б неточне рішення.
 */
export function needsFullHistory(
  habit: Habit,
  done: readonly string[],
  skipsForHabit: Record<string, HabitSkip> | undefined,
  todayKey: string,
): boolean {
  if (!eligibleToday(habit, done, skipsForHabit, todayKey)) return false;
  const windowStart = lookbackStartKey(todayKey);
  // Звичка почалась усередині вікна: усю її історію вже прочитано.
  if (habit.startDate && habit.startDate >= windowStart) return false;
  const oldEdgeEnd = dateKeyMinusDays(windowStart, -EDGE_SLACK_DAYS);
  const recentStart = dateKeyMinusDays(todayKey, EDGE_SLACK_DAYS);
  const keys = [...done, ...Object.keys(skipsForHabit ?? {})];
  const inRange = (from: string, to: string): boolean =>
    keys.some((k) => k >= from && k <= to) || pauseOverlaps(habit, from, to);
  return inRange(windowStart, oldEdgeEnd) && inRange(recentStart, todayKey);
}

/** Звички, яким треба дочитати повну історію. */
export function habitIdsNeedingFullHistory(h: UserStreakHistory): string[] {
  return h.habits
    .filter((habit) =>
      needsFullHistory(
        habit,
        h.completions[habit.id] ?? [],
        h.skips[habit.id],
        h.todayKey,
      ),
    )
    .map((habit) => habit.id);
}

/**
 * Серії під загрозою людини. `full` підміняє історію звичок, які просили
 * дочитування (`habitIdsNeedingFullHistory`).
 */
export function streaksAtRiskFor(
  h: UserStreakHistory,
  full?: FullHistory,
): StreakAtRisk[] {
  const completions: Record<string, string[]> = { ...h.completions };
  const skips: Record<string, Record<string, HabitSkip>> = { ...h.skips };
  if (full) {
    for (const [id, keys] of Object.entries(full.completions)) {
      completions[id] = keys;
    }
    for (const [id, bySkip] of Object.entries(full.skips)) {
      skips[id] = bySkip;
    }
  }
  return selectStreaksAtRisk(
    { habits: h.habits, completions, skips },
    h.todayKey,
  );
}

/** Часи власних нагадувань звички, що припали на `[hm - 30 хв, hm]`. */
function recentReminderTimes(habit: Habit, nowMin: number): string[] {
  return normalizeReminderTimes(habit).filter((t) => {
    const ago = nowMin - hmToMinute(t);
    return ago >= 0 && ago <= OWN_REMINDER_RECENT_MIN;
  });
}

/**
 * Ключі журналу `push_reminder_log` власних нагадувань звичок, які могли б
 * виключити звичку зі зведення на хвилині `hm` доби `dayKey`. Формат той
 * самий, що в проході нагадувань (`reminderNotifyKey`). Ключ там
 * застовпується лише після виграного слота стелі, тож його наявність означає
 * «нагадування справді пішло».
 */
export function recentOwnReminderKeys(
  habits: readonly Habit[],
  hm: string,
  dayKey: string,
): string[] {
  const nowMin = hmToMinute(hm);
  return habits.flatMap((habit) =>
    recentReminderTimes(habit, nowMin).map((t) =>
      reminderNotifyKey(habit.id, t, dayKey),
    ),
  );
}

export interface OwnReminderSplit {
  items: StreakAtRisk[];
  /**
   * Чи виключення скінчиться ДО кінця вікна довибору: тоді наступна хвилина
   * вікна ще може дати зведення, і ключ дня займати не можна. Якщо ні,
   * чекати нема чого.
   */
  retryable: boolean;
}

/**
 * Прибрати зі зведення звички, чиє власне нагадування СПРАВДІ надіслано за
 * останні `OWN_REMINDER_RECENT_MIN` хвилин (як клієнт, що виключає за фактом
 * показу). Нагадування, яке не пішло (стеля, тихі години), звичку не
 * виключає; нагадування, час якого ще попереду, теж.
 *
 * `sentKeys` це підмножина `recentOwnReminderKeys`, що є в журналі.
 */
export function withoutSentOwnReminders(
  items: readonly StreakAtRisk[],
  habits: readonly Habit[],
  hm: string,
  dayKey: string,
  sentKeys: ReadonlySet<string>,
): OwnReminderSplit {
  const byId = new Map(habits.map((x) => [x.id, x]));
  const nowMin = hmToMinute(hm);
  const endMin = hmToMinute(STREAK_RISK_WINDOW_END_HM);
  const kept: StreakAtRisk[] = [];
  let retryable = false;
  for (const item of items) {
    const habit = byId.get(item.habitId);
    const sent = habit
      ? recentReminderTimes(habit, nowMin).filter((t) =>
          sentKeys.has(reminderNotifyKey(habit.id, t, dayKey)),
        )
      : [];
    if (sent.length === 0) {
      kept.push(item);
      continue;
    }
    // Виключення тримається, поки найпізніше з надісланих не старше 30 хв.
    const lastMin = Math.max(...sent.map(hmToMinute));
    if (lastMin + OWN_REMINDER_RECENT_MIN + 1 <= endMin) retryable = true;
  }
  return { items: kept, retryable };
}

/** Чи `dateKey` людини лежить у прочитаному вікні (для фільтра `> today`). */
export function notAfter(keys: readonly string[], todayKey: string): string[] {
  return keys.filter((k) => k <= todayKey);
}
