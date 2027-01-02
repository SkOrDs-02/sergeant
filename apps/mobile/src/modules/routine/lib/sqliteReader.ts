/**
 * SQLite-backed read path for routine state fields (mobile).
 *
 * Mirror of `apps/web/src/modules/routine/lib/sqliteReader.ts`. See
 * the web copy for the full design rationale (PR #025 of
 * `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`).
 *
 * **Stage 10 mobile mirror** extends the reader from completions-only
 * (routine_entries) to the full-state tables introduced in PR #070r-schema:
 *
 *   - `routine_habits` → `Habit[]`
 *   - `routine_tags` → `Tag[]`
 *   - `routine_categories` → `Category[]`
 *   - `routine_prefs` → `RoutinePrefs`
 *   - `routine_habit_order` → `string[]`
 *   - `routine_completion_notes` → `Record<string, string>`
 *   - `routine_habit_skips` → пропуски за звичкою й днем
 *
 * Readers expose a synchronous cache over expo-sqlite. Boot, write-through
 * updates and sync pulls refresh the data consumed by Routine and Hub Reports.
 */

import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import {
  defaultRoutineState,
  type RoutineState,
  parseHabitSkipKey,
  SKIP_REASONS,
  type Habit,
  type HabitSkip,
  type PauseInterval,
  type Tag,
  type Category,
  type RoutinePrefs,
  type WeeklyTargetInterval,
} from "@sergeant/routine-domain";

// -----------------------------------------------------------------------
// Legacy completions cache (unchanged API, still used by loadRoutineState)
// -----------------------------------------------------------------------

export interface SqliteCompletionsCache {
  completions: Record<string, string[]>;
  refreshedAt: string | null;
}

const EMPTY_CACHE: SqliteCompletionsCache = {
  completions: {},
  refreshedAt: null,
};

let cache: SqliteCompletionsCache = { ...EMPTY_CACHE };

let requiredBackupReadback: {
  completionsUserId?: string;
  stateUserId?: string;
} | null = null;

/** Після локального імпорту старі кеші не є джерелом резервної копії. */
export function requireRoutineBackupReadback(): void {
  requiredBackupReadback = {};
}

export function assertRoutineBackupSnapshotReady(): void {
  if (
    requiredBackupReadback &&
    (!requiredBackupReadback.completionsUserId ||
      requiredBackupReadback.stateUserId !==
        requiredBackupReadback.completionsUserId)
  ) {
    throw new Error(
      "Не вдалося підтвердити локальні дані Рутини для експорту.",
    );
  }
}

export function getCachedSqliteCompletions(): SqliteCompletionsCache {
  return cache;
}

async function readSqliteCompletions(
  client: SqliteMigrationClient,
  userId: string,
): Promise<SqliteCompletionsCache["completions"]> {
  const rows = await client.all<{ id: string }>(
    `SELECT id FROM routine_entries
      WHERE user_id = ? AND deleted_at IS NULL`,
    [userId],
  );

  const completions: Record<string, string[]> = {};
  for (const row of rows) {
    const sep = row.id.indexOf(":");
    if (sep <= 0 || sep === row.id.length - 1) continue;
    const habitId = row.id.slice(0, sep);
    const dateKey = row.id.slice(sep + 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    const list = completions[habitId];
    if (list) list.push(dateKey);
    else completions[habitId] = [dateKey];
  }

  for (const list of Object.values(completions)) {
    list.sort();
  }

  return completions;
}

export async function refreshSqliteCompletions(
  client: SqliteMigrationClient,
  userId: string,
): Promise<SqliteCompletionsCache> {
  const readback = requiredBackupReadback;
  const completions = await readSqliteCompletions(client, userId);
  cache = { completions, refreshedAt: new Date().toISOString() };
  if (readback) readback.completionsUserId = userId;
  return cache;
}

export function clearSqliteCompletionsCache(): void {
  cache = { ...EMPTY_CACHE };
}

// -----------------------------------------------------------------------
// Stage 10: full-state SQLite read cache
// -----------------------------------------------------------------------

export interface SqliteRoutineStateCache {
  habits: Habit[];
  tags: Tag[];
  categories: Category[];
  prefs: RoutinePrefs;
  habitOrder: string[];
  completionNotes: Record<string, string>;
  skips: Record<string, Record<string, HabitSkip>>;
  refreshedAt: string | null;
}

const EMPTY_STATE_CACHE: SqliteRoutineStateCache = {
  habits: [],
  tags: [],
  categories: [],
  prefs: {},
  habitOrder: [],
  completionNotes: {},
  skips: {},
  refreshedAt: null,
};

let stateCache: SqliteRoutineStateCache = { ...EMPTY_STATE_CACHE };

/** Returns the current full-state cache (sync, zero-cost). */
export function getCachedSqliteRoutineState(): SqliteRoutineStateCache {
  return stateCache;
}

async function readSqliteRoutineState(
  client: SqliteMigrationClient,
  userId: string,
): Promise<Omit<SqliteRoutineStateCache, "refreshedAt">> {
  const [habits, tags, categories, prefs, order, notes, skips] =
    await Promise.all([
      readHabits(client, userId),
      readTags(client, userId),
      readCategories(client, userId),
      readPrefs(client, userId),
      readHabitOrder(client, userId),
      readCompletionNotes(client, userId),
      readHabitSkips(client, userId),
    ]);

  return {
    habits,
    tags,
    categories,
    prefs,
    habitOrder: order,
    completionNotes: notes,
    skips,
  };
}

/** Знімок поточного SQLite-профілю для імпорту без зміни кешу. */
export async function readRoutineStateForRestore(
  client: SqliteMigrationClient,
  userId: string,
): Promise<RoutineState> {
  const [stored, completions] = await Promise.all([
    readSqliteRoutineState(client, userId),
    readSqliteCompletions(client, userId),
  ]);
  const defaults = defaultRoutineState();
  return {
    ...defaults,
    ...stored,
    prefs: { ...defaults.prefs, ...stored.prefs },
    completions,
  };
}

/**
 * Refresh the full-state cache from all Stage 10 SQLite tables.
 * Call after boot migration, after dual-write, and after sync pull.
 */
export async function refreshSqliteRoutineState(
  client: SqliteMigrationClient,
  userId: string,
): Promise<SqliteRoutineStateCache> {
  const readback = requiredBackupReadback;
  const stored = await readSqliteRoutineState(client, userId);
  stateCache = { ...stored, refreshedAt: new Date().toISOString() };
  if (readback) readback.stateUserId = userId;
  return stateCache;
}

/** Reset full-state cache — used by tests. */
export function clearSqliteRoutineStateCache(): void {
  stateCache = { ...EMPTY_STATE_CACHE };
}

/**
 * Stage 8 PR #057r-tombstone-mobile — write-through cache update.
 *
 * Called by `saveRoutineState()` after firing the dual-write so
 * subsequent synchronous `loadRoutineState()` calls see the just-saved
 * fields without waiting for the async dual-write → SQLite round trip.
 * The next `refreshSqliteRoutineState(client, userId)` (boot, sync
 * pull, scheduled refresh) replaces these in-memory values with the
 * canonical SQLite read.
 */
export function setCachedSqliteRoutineState(
  state: Pick<
    SqliteRoutineStateCache,
    | "habits"
    | "tags"
    | "categories"
    | "prefs"
    | "habitOrder"
    | "completionNotes"
  >,
): void {
  stateCache = {
    ...stateCache,
    habits: state.habits,
    tags: state.tags,
    categories: state.categories,
    prefs: state.prefs,
    habitOrder: state.habitOrder,
    completionNotes: state.completionNotes,
    refreshedAt: new Date().toISOString(),
  };
}

/**
 * Stage 8 PR #057r-tombstone-mobile — write-through cache update for
 * the legacy completions cache. Mirrors {@link setCachedSqliteRoutineState}
 * for the `getCachedSqliteCompletions()` slice.
 */
export function setCachedSqliteCompletions(
  completions: Record<string, string[]>,
): void {
  cache = { completions, refreshedAt: new Date().toISOString() };
}

export function publishRoutineRestoreSnapshot(state: RoutineState): void {
  setCachedSqliteRoutineState(state);
  stateCache = { ...stateCache, skips: state.skips ?? {} };
  setCachedSqliteCompletions(state.completions);
  requiredBackupReadback = null;
}

/**
 * Test helper: seed the full-state cache directly without running
 * migrations / SQLite queries.
 */
export function __setRoutineSqliteStateCacheForTests(
  partial: Partial<SqliteRoutineStateCache>,
): void {
  stateCache = {
    ...EMPTY_STATE_CACHE,
    refreshedAt: new Date().toISOString(),
    ...partial,
  };
}

/**
 * Test helper: seed the legacy completions cache.
 */
export function __setRoutineSqliteCompletionsCacheForTests(
  partial: Partial<SqliteCompletionsCache>,
): void {
  cache = {
    ...EMPTY_CACHE,
    refreshedAt: new Date().toISOString(),
    ...partial,
  };
}

// -----------------------------------------------------------------------
// Per-table readers (Stage 10)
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
}

async function readHabits(
  client: SqliteMigrationClient,
  userId: string,
): Promise<Habit[]> {
  const rows = await client.all<HabitRow>(
    `SELECT id, name, emoji, tag_ids_json, category_id,
            archived, paused, recurrence, start_date, end_date,
            time_of_day, reminder_times_json, weekdays_json,
            pause_intervals_json, weekly_target_history_json, created_at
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
  }));
}

async function readHabitSkips(
  client: SqliteMigrationClient,
  userId: string,
): Promise<SqliteRoutineStateCache["skips"]> {
  const rows = await client.all<{
    skip_key: string;
    reason: string;
    note: string;
    at: string;
  }>(
    `SELECT skip_key, reason, note, at FROM routine_habit_skips
      WHERE user_id = ? AND deleted_at IS NULL`,
    [userId],
  );
  const skips = new Map<string, Record<string, HabitSkip>>();
  for (const row of rows) {
    const key = parseHabitSkipKey(row.skip_key);
    if (!key) continue;
    const byDay = skips.get(key.habitId) ?? {};
    byDay[key.dateKey] = {
      reason: SKIP_REASONS.find((reason) => reason === row.reason) ?? "other",
      at: row.at,
      ...(row.note ? { note: row.note } : {}),
    };
    skips.set(key.habitId, byDay);
  }
  return Object.fromEntries(skips);
}

interface TagRow extends Record<string, unknown> {
  id: string;
  name: string;
  scope: string;
}

async function readTags(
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

async function readCategories(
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

async function readPrefs(
  client: SqliteMigrationClient,
  userId: string,
): Promise<RoutinePrefs> {
  const rows = await client.all<
    { data_json: string } & Record<string, unknown>
  >(`SELECT data_json FROM routine_prefs WHERE user_id = ?`, [userId]);
  if (rows.length === 0) return {};
  return safeJsonParse<RoutinePrefs>(rows[0]!.data_json, {});
}

async function readHabitOrder(
  client: SqliteMigrationClient,
  userId: string,
): Promise<string[]> {
  const rows = await client.all<
    { order_json: string } & Record<string, unknown>
  >(`SELECT order_json FROM routine_habit_order WHERE user_id = ?`, [userId]);
  if (rows.length === 0) return [];
  return safeJsonParse<string[]>(rows[0]!.order_json, []);
}

async function readCompletionNotes(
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
