/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Посторінкові SELECT-читачі таблиць Рутини (`routine_habits`, `routine_tags`,
 * …). Винесено з `sqliteReader.ts` (Hard Rule #18, ≤600 рядків): там лишились
 * кеші, seq-гварди й злиття холодного запису.
 */

import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import {
  SKIP_REASONS,
  isAutoMarkSource,
  normalizeHabitCounts,
  parseHabitSkipKey,
  type Habit,
  type HabitSkip,
  type PauseInterval,
  type Tag,
  type Category,
  type RoutinePrefs,
  type SkipReason,
  type WeeklyTargetInterval,
} from "@sergeant/routine-domain";

// -----------------------------------------------------------------------
// Per-table readers
// -----------------------------------------------------------------------

interface HabitRow extends Record<string, unknown> {
  id: string;
  name: string;
  emoji: string;
  tag_ids_json: string;
  category_id: string | null;
  archived: number;
  paused: number;
  recurrence: string;
  start_date: string | null;
  end_date: string | null;
  time_of_day: string;
  reminder_times_json: string;
  weekdays_json: string;
  pause_intervals_json: string;
  weekly_target_history_json: string;
  created_at: string;
  count_target: number | null;
  count_unit: string | null;
  auto_mark_source: string | null;
}

export async function readHabits(
  client: SqliteMigrationClient,
  userId: string,
): Promise<Habit[]> {
  const rows = await client.all<HabitRow>(
    `SELECT id, name, emoji, tag_ids_json, category_id,
            archived, paused, recurrence, start_date, end_date,
            time_of_day, reminder_times_json, weekdays_json,
            pause_intervals_json, weekly_target_history_json, created_at,
            count_target, count_unit, auto_mark_source
       FROM routine_habits
      WHERE user_id = ? AND deleted_at IS NULL
      ORDER BY id ASC`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    emoji: r.emoji || undefined,
    tagIds: safeJsonParse<string[]>(r.tag_ids_json, []),
    categoryId: r.category_id ?? undefined,
    archived: r.archived === 1,
    paused: r.paused === 1,
    recurrence: r.recurrence,
    startDate: r.start_date ?? undefined,
    endDate: r.end_date ?? undefined,
    timeOfDay: r.time_of_day || undefined,
    reminderTimes: safeJsonParse<string[]>(r.reminder_times_json, []),
    weekdays: safeJsonParse<number[]>(r.weekdays_json, []),
    pauseIntervals: safeJsonParse<PauseInterval[]>(r.pause_intervals_json, []),
    weeklyTargetHistory: safeJsonParse<WeeklyTargetInterval[]>(
      r.weekly_target_history_json,
      [],
    ),
    createdAt: r.created_at,
    // Міграція 170: лише присутні значення, щоб звичка «так/ні» лишалась
    // без цих ключів (`normalizeHabitCounterFields`).
    ...(r.count_target != null ? { countTarget: r.count_target } : {}),
    ...(r.count_unit ? { countUnit: r.count_unit } : {}),
    ...(isAutoMarkSource(r.auto_mark_source)
      ? { autoMarkSource: r.auto_mark_source }
      : {}),
  }));
}

interface TagRow extends Record<string, unknown> {
  id: string;
  name: string;
  scope: string;
}

export async function readTags(
  client: SqliteMigrationClient,
  userId: string,
): Promise<Tag[]> {
  const rows = await client.all<TagRow>(
    `SELECT id, name, scope FROM routine_tags
      WHERE user_id = ? AND deleted_at IS NULL ORDER BY id ASC`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    scope: r.scope || undefined,
  }));
}

interface CategoryRow extends Record<string, unknown> {
  id: string;
  name: string;
  emoji: string;
}

export async function readCategories(
  client: SqliteMigrationClient,
  userId: string,
): Promise<Category[]> {
  const rows = await client.all<CategoryRow>(
    `SELECT id, name, emoji FROM routine_categories
      WHERE user_id = ? AND deleted_at IS NULL ORDER BY id ASC`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    emoji: r.emoji || undefined,
  }));
}

export async function readPrefs(
  client: SqliteMigrationClient,
  userId: string,
): Promise<RoutinePrefs> {
  const rows = await client.all<
    { data_json: string } & Record<string, unknown>
  >(`SELECT data_json FROM routine_prefs WHERE user_id = ?`, [userId]);
  const first = rows[0];
  if (!first) return {};
  return safeJsonParse<RoutinePrefs>(first.data_json, {});
}

export async function readHabitOrder(
  client: SqliteMigrationClient,
  userId: string,
): Promise<string[]> {
  const rows = await client.all<
    { order_json: string } & Record<string, unknown>
  >(`SELECT order_json FROM routine_habit_order WHERE user_id = ?`, [userId]);
  const first = rows[0];
  if (!first) return [];
  return safeJsonParse<string[]>(first.order_json, []);
}

export async function readCompletionNotes(
  client: SqliteMigrationClient,
  userId: string,
): Promise<Record<string, string>> {
  const rows = await client.all<
    { note_key: string; note: string } & Record<string, unknown>
  >(
    `SELECT note_key, note FROM routine_completion_notes
      WHERE user_id = ? AND deleted_at IS NULL`,
    [userId],
  );
  const out: Record<string, string> = {};
  for (const row of rows) out[row.note_key] = row.note;
  return out;
}

interface SkipRow extends Record<string, unknown> {
  skip_key: string;
  reason: string;
  note: string;
  at: string;
}

export async function readHabitSkips(
  client: SqliteMigrationClient,
  userId: string,
): Promise<Record<string, Record<string, HabitSkip>>> {
  const rows = await client.all<SkipRow>(
    `SELECT skip_key, reason, note, at FROM routine_habit_skips
      WHERE user_id = ? AND deleted_at IS NULL`,
    [userId],
  );
  const out: Record<string, Record<string, HabitSkip>> = {};
  for (const row of rows) {
    const parsed = parseHabitSkipKey(row.skip_key);
    // Битий ключ пропускаємо мовчки: він не адресує жодного дня, тож
    // «відновити» з нього нічого. Кидати тут означало б завалити весь
    // boot-читач через один зіпсований рядок.
    if (!parsed) continue;
    const forHabit = out[parsed.habitId] ?? {};
    forHabit[parsed.dateKey] = {
      reason: normalizeSkipReason(row.reason),
      at: row.at,
      ...(row.note ? { note: row.note } : {}),
    };
    out[parsed.habitId] = forHabit;
  }
  return out;
}

interface CountRow extends Record<string, unknown> {
  habit_id: string;
  date_key: string;
  count: number;
}

/** Кроки лічильника (Р-1 (а)); нулі й сміття відкидає нормалізатор домену. */
export async function readHabitCounts(
  client: SqliteMigrationClient,
  userId: string,
): Promise<Record<string, Record<string, number>>> {
  const rows = await client.all<CountRow>(
    `SELECT habit_id, date_key, count FROM routine_habit_counts
      WHERE user_id = ? AND deleted_at IS NULL`,
    [userId],
  );
  const raw: Record<string, Record<string, number>> = {};
  for (const row of rows) {
    (raw[row.habit_id] ??= {})[row.date_key] = Number(row.count);
  }
  return normalizeHabitCounts(raw);
}

/** Нерозпізнана причина деградує в `other`, а не валить читання. */
function normalizeSkipReason(raw: string): SkipReason {
  return (SKIP_REASONS as readonly string[]).includes(raw)
    ? (raw as SkipReason)
    : "other";
}

// -----------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------

function safeJsonParse<T>(json: string, fallback: T): T {
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}
