/**
 * Запити кроку «Серія під загрозою» (`./streakRiskSweep.ts`): усе, що читає
 * чи пише БД. Винесено, щоб файл кроку лишався читабельним і в межах
 * `max-lines` (Hard Rule #18).
 *
 * Усі читання пакетні: один запит на вид даних на ПАЧКУ людей, не по людині.
 */

import type { Pool } from "pg";

import {
  parseHabitSkipKey,
  streakAtRiskNotifyKey,
  type Habit,
  type HabitSkip,
  type SkipReason,
} from "@sergeant/routine-domain";

import {
  isHabitRowSchedulable,
  toHabit,
  warnPoisonedHabitOnce,
  type RoutineHabitDbRow,
} from "./sweep.js";
import type { UserClockRow } from "./userClock.js";

/** Рядок кандидата: налаштування людини, тумблери й наявність «куди слати». */
export interface CandidateRow extends UserClockRow {
  user_id: string;
  reminders_enabled: string | null;
  risk_enabled: string | null;
  privacy: string | null;
  has_target: boolean;
}

/**
 * Люди з увімкненими нагадуваннями й тумблером зведення, у яких є хоч одна
 * активна звичка. `has_target` не фільтр, а колонка: «немає підписки» має
 * лишитись видимою причиною в метриці.
 */
export async function loadCandidates(pool: Pool): Promise<CandidateRow[]> {
  const { rows } = await pool.query<CandidateRow>(
    `SELECT p.user_id,
            p.data->>'routineRemindersEnabled' AS reminders_enabled,
            p.data->>'routineStreakAtRiskEnabled' AS risk_enabled,
            p.data->>'routineReminderPrivacy' AS privacy,
            u.push_daily_cap, u.time_zone, u.quiet_hours_enabled,
            u.quiet_hours_start_min, u.quiet_hours_end_min,
            (EXISTS (SELECT 1 FROM push_subscriptions s
                      WHERE s.user_id = p.user_id AND s.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM push_devices d
                         WHERE d.user_id = p.user_id AND d.deleted_at IS NULL)
            ) AS has_target
       FROM routine_prefs p
       LEFT JOIN user_preferences u ON u.user_id = p.user_id
      WHERE (p.data->>'routineRemindersEnabled') = 'true'
        AND COALESCE(p.data->>'routineStreakAtRiskEnabled', 'true') <> 'false'
        AND EXISTS (SELECT 1 FROM routine_habits h
                     WHERE h.user_id = p.user_id AND h.deleted_at IS NULL
                       AND h.archived = false)`,
  );
  return rows;
}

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
