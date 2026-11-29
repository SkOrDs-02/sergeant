/**
 * Запити кроку «Серія під загрозою» (`./streakRiskSweep.ts`): усе, що читає
 * чи пише БД. Винесено, щоб файл кроку лишався читабельним і в межах
 * `max-lines` (Hard Rule #18).
 *
 * Усі читання пакетні: один запит на вид даних на ПАЧКУ людей, не по людині.
 */

import type { Pool } from "pg";

import {
  isFlexibleHabit,
  parseHabitSkipKey,
  streakAtRiskNotifyKey,
  type Habit,
  type HabitSkip,
  type SkipReason,
} from "@sergeant/routine-domain";

import { logger, serializeError } from "../../obs/logger.js";
import { budgetSlotKey } from "./budget.js";
import {
  laterHabitPushes,
  remainingBudgetSlots,
  shouldReserveForHabits,
} from "./streakRisk.js";
import type { UserClock } from "./userClock.js";
import {
  isHabitRowSchedulable,
  loadCompleted,
  loadSkipped,
  loadWeekCompletions,
  toHabit,
  warnPoisonedHabitOnce,
  type RoutineHabitDbRow,
} from "./sweep.js";

/** Людина й її доба: усе, що потрібно для пошуку ключів у журналі. */
export interface UserDay {
  userId: string;
  dayKey: string;
}

/** Ті з людей, у кого ключ дня вже застовплено: дешевий пошук за PK журналу. */
export async function loadClaimedKeys(
  pool: Pool,
  users: readonly UserDay[],
): Promise<Set<string>> {
  const { rows } = await pool.query<{ user_id: string }>(
    `SELECT user_id
       FROM push_reminder_log
      WHERE (user_id, dedup_key) IN (
        SELECT * FROM unnest($1::text[], $2::text[]))`,
    [
      users.map((u) => u.userId),
      users.map((u) => streakAtRiskNotifyKey(u.dayKey)),
    ],
  );
  return new Set(rows.map((r) => r.user_id));
}

/**
 * Які з ключів власних нагадувань справді є в журналі. Один запит на пачку.
 * Повертає `userId|dedup_key`.
 */
export async function loadSentReminderKeys(
  pool: Pool,
  pairs: readonly { userId: string; key: string }[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (pairs.length === 0) return out;
  const { rows } = await pool.query<{ user_id: string; dedup_key: string }>(
    `SELECT user_id, dedup_key
       FROM push_reminder_log
      WHERE (user_id, dedup_key) IN (
        SELECT * FROM unnest($1::text[], $2::text[]))`,
    [pairs.map((p) => p.userId), pairs.map((p) => p.key)],
  );
  for (const r of rows) out.add(`${r.user_id}|${r.dedup_key}`);
  return out;
}

/** Активні денні звички людей (не flexible, не once, не архівні). */
export async function loadHabits(
  pool: Pool,
  userIds: readonly string[],
): Promise<Map<string, Habit[]>> {
  const { rows } = await pool.query<RoutineHabitDbRow>(
    `SELECT t.user_id, t.id, t.name, t.emoji, t.archived, t.paused,
            t.pause_intervals, t.recurrence, t.start_date, t.end_date,
            t.time_of_day, t.reminder_times, t.weekdays,
            t.weekly_target_history, NULL::text AS privacy
       FROM routine_habits t
      WHERE t.user_id = ANY($1)
        AND t.deleted_at IS NULL
        AND t.archived = false
        AND COALESCE(t.recurrence, 'daily') NOT IN ('flexible', 'once')`,
    [userIds],
  );
  const out = new Map<string, Habit[]>();
  for (const row of rows) {
    if (!isHabitRowSchedulable(row)) {
      warnPoisonedHabitOnce(row);
      continue;
    }
    const list = out.get(row.user_id);
    if (list) list.push(toHabit(row));
    else out.set(row.user_id, [toHabit(row)]);
  }
  return out;
}

/** Остання подія дня виграє; `undone` знімає відмітку (як у `loadCompleted`). */
export async function loadCompletions(
  pool: Pool,
  userIds: readonly string[],
  habitIds: readonly string[],
  fromKey: string,
): Promise<Map<string, Record<string, string[]>>> {
  const out = new Map<string, Record<string, string[]>>();
  if (userIds.length === 0 || habitIds.length === 0) return out;
  const { rows } = await pool.query<{
    user_id: string;
    habit_id: string;
    date_key: string;
    state: string;
  }>(
    `SELECT DISTINCT ON (user_id, habit_id, date_key)
            user_id, habit_id, date_key, state
       FROM routine_completion_events
      WHERE user_id = ANY($1) AND habit_id = ANY($2) AND date_key >= $3
      ORDER BY user_id, habit_id, date_key, occurred_at DESC`,
    [userIds, habitIds, fromKey],
  );
  for (const row of rows) {
    if (row.state === "undone") continue;
    let byHabit = out.get(row.user_id);
    if (!byHabit) out.set(row.user_id, (byHabit = {}));
    (byHabit[row.habit_id] ??= []).push(row.date_key);
  }
  return out;
}

const SKIP_REASONS: ReadonlySet<string> = new Set([
  "sick",
  "travel",
  "busy",
  "rest",
  "other",
]);

/**
 * Усі активні «не зміг» людей. Без обмеження за датою: рядків мало (це
 * свідома заява користувача), а повна історія пропусків потрібна точному
 * розрахунку серії (`skip` скидає лічильник мовчазних пропусків).
 */
export async function loadSkips(
  pool: Pool,
  userIds: readonly string[],
): Promise<Map<string, Record<string, Record<string, HabitSkip>>>> {
  const out = new Map<string, Record<string, Record<string, HabitSkip>>>();
  const { rows } = await pool.query<{
    user_id: string;
    skip_key: string;
    reason: string;
    at: Date | string;
  }>(
    `SELECT user_id, skip_key, reason, "at"
       FROM routine_habit_skips
      WHERE user_id = ANY($1) AND deleted_at IS NULL`,
    [userIds],
  );
  for (const row of rows) {
    const parsed = parseHabitSkipKey(row.skip_key);
    if (!parsed) continue;
    const at = row.at instanceof Date ? row.at.toISOString() : String(row.at);
    const reason = (
      SKIP_REASONS.has(row.reason) ? row.reason : "other"
    ) as SkipReason;
    let byHabit = out.get(row.user_id);
    if (!byHabit) out.set(row.user_id, (byHabit = {}));
    (byHabit[parsed.habitId] ??= {})[parsed.dateKey] = { reason, at };
  }
  return out;
}

/** Застовпити ключ дня. `true`: цей процес виграв. */
export async function claimKey(
  pool: Pool,
  userId: string,
  dayKey: string,
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `INSERT INTO push_reminder_log (user_id, dedup_key, module, day_key)
          VALUES ($1, $2, 'routine', $3)
     ON CONFLICT (user_id, dedup_key) DO NOTHING`,
    [userId, streakAtRiskNotifyKey(dayKey), dayKey],
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Зняти ключ дня, який щойно застовпив ЦЕЙ процес, коли між claim і
 * відправкою щось зламалось: інакше доба пропадає, а наступна хвилина
 * довибору дешево відсіює людину як «вже оброблену».
 */
export async function releaseKey(
  pool: Pool,
  userId: string,
  dayKey: string,
): Promise<void> {
  await pool.query(
    `DELETE FROM push_reminder_log
      WHERE user_id = $1 AND dedup_key = $2 AND module = 'routine'`,
    [userId, streakAtRiskNotifyKey(dayKey)],
  );
}

/** Людина, для якої читаємо дані «що ще нагадає основний прохід». */
export interface ReserveUser {
  userId: string;
  dayKey: string;
  cap: number;
}

/** Усе, що читає розрахунок «берегти слот звичкам» для пачки людей. */
export interface ReserveData {
  /** Звички з будь-яким нагадуванням (разом із гнучкими й разовими). */
  habits: Map<string, Habit[]>;
  completed: Map<string, Set<string>>;
  skipped: Map<string, Set<string>>;
  week: Map<string, Map<string, string[]>>;
  /** `userId|ключ` слотів стелі, які вже зайняті сьогодні. */
  takenSlots: Set<string>;
}

/**
 * Звички людей з нагадуваннями: той самий відбір, що в основному проході
 * (`loadRoutineCandidates`), але без фільтра підписки (кандидати зведення
 * вже мають куди слати). Окремо від `loadHabits`: той навмисно не бере
 * гнучкі й разові звички, а нагадування вони слати вміють.
 */
async function loadReminderHabits(
  pool: Pool,
  userIds: readonly string[],
): Promise<Map<string, Habit[]>> {
  const { rows } = await pool.query<RoutineHabitDbRow>(
    `SELECT t.user_id, t.id, t.name, t.emoji, t.archived, t.paused,
            t.pause_intervals, t.recurrence, t.start_date, t.end_date,
            t.time_of_day, t.reminder_times, t.weekdays,
            t.weekly_target_history, NULL::text AS privacy
       FROM routine_habits t
      WHERE t.user_id = ANY($1)
        AND t.deleted_at IS NULL
        AND t.archived = false
        AND (t.reminder_times <> '[]'::jsonb OR t.time_of_day IS NOT NULL)`,
    [userIds],
  );
  const out = new Map<string, Habit[]>();
  for (const row of rows) {
    if (!isHabitRowSchedulable(row)) {
      warnPoisonedHabitOnce(row);
      continue;
    }
    const list = out.get(row.user_id);
    if (list) list.push(toHabit(row));
    else out.set(row.user_id, [toHabit(row)]);
  }
  return out;
}

/** Злити результати окремих доб (людина лежить рівно в одній групі). */
function mergeMaps<T>(parts: readonly Map<string, T>[]): Map<string, T> {
  return new Map(parts.flatMap((part) => [...part]));
}

/**
 * Дані для рішення «берегти слот звичкам» пачці людей. Кількість запитів
 * НЕ залежить від числа людей: звички (1), зайняті слоти стелі (1, лише
 * коли в когось є такі звички), а
 * відмітки, «не зміг» і тиждень гнучких звичок по одному запиту на кожну
 * різну добу пристрою в пачці (на практиці 1-2); тиждень лише коли є
 * гнучкі звички. Люди без нагадувань звичок далі запитів не викликають.
 */
export async function loadReserveData(
  pool: Pool,
  users: readonly ReserveUser[],
): Promise<ReserveData> {
  const userIds = users.map((u) => u.userId);
  const habits = await loadReminderHabits(pool, userIds);
  // Далі лише люди зі звичками-нагадувачами: решті звичкам нічого берегти.
  const withHabits = users.filter((u) => habits.has(u.userId));
  const takenSlots = await loadSentReminderKeys(
    pool,
    withHabits.flatMap((u) =>
      Array.from({ length: Math.max(0, u.cap) }, (_, i) => ({
        userId: u.userId,
        key: budgetSlotKey(u.dayKey, i + 1),
      })),
    ),
  );

  const byDay = new Map<string, string[]>();
  for (const u of withHabits) {
    const list = byDay.get(u.dayKey);
    if (list) list.push(u.userId);
    else byDay.set(u.dayKey, [u.userId]);
  }
  const allHabits = (ids: readonly string[]): Habit[] =>
    ids.flatMap((id) => habits.get(id) ?? []);
  const days = [...byDay];
  const [completed, skipped, week] = await Promise.all([
    Promise.all(days.map(([dk, ids]) => loadCompleted(pool, ids, dk))),
    Promise.all(
      days.map(([dk, ids]) =>
        loadSkipped(
          pool,
          ids,
          allHabits(ids).map((h) => h.id),
          dk,
        ),
      ),
    ),
    Promise.all(
      days.map(([dk, ids]) =>
        loadWeekCompletions(
          pool,
          ids,
          allHabits(ids)
            .filter(isFlexibleHabit)
            .map((h) => h.id),
          dk,
        ),
      ),
    ),
  ]);
  return {
    habits,
    completed: mergeMaps(completed),
    skipped: mergeMaps(skipped),
    week: mergeMaps(week),
    takenSlots,
  };
}

/**
 * Хто з людей пачки має зберегти слот стелі нагадуванням звичок (рішення
 * власника 2026-11-29: власні нагадування мають пріоритет над зведенням).
 * Збій читання не блокує зведення: поведінка тоді як до правила, у лог лише
 * попередження без даних людей.
 */
export async function reservedForHabits(
  pool: Pool,
  users: readonly (UserClock & { userId: string })[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (users.length === 0) return out;
  try {
    const data = await loadReserveData(pool, users);
    for (const { userId, dayKey, hm, cap, quiet } of users) {
      if (!data.habits.has(userId)) continue;
      const remaining = remainingBudgetSlots(
        userId,
        dayKey,
        cap,
        data.takenSlots,
      );
      // Немає вільного слота: далі це `cap_exhausted`, звичкам нічого берегти.
      if (remaining <= 0) continue;
      let later = 0;
      try {
        later = laterHabitPushes({
          habits: data.habits.get(userId) ?? [],
          dayKey,
          hm,
          cap,
          quiet,
          completedHabitIds: data.completed.get(userId) ?? new Set(),
          skippedHabitIds: data.skipped.get(userId) ?? new Set(),
          weekCompletionsByHabitId: data.week.get(userId) ?? new Map(),
        });
      } catch (err) {
        // Отруєний розклад однієї людини не блокує її зведення.
        logger.warn({
          msg: "routine_streak_risk_reserve_user_failed",
          err: serializeError(err, { includeStack: false }),
        });
      }
      if (shouldReserveForHabits(remaining, later)) out.add(userId);
    }
  } catch (err) {
    logger.warn({
      msg: "routine_streak_risk_reserve_failed",
      err: serializeError(err, { includeStack: false }),
    });
  }
  return out;
}
