/**
 * Pre-built SQL constants for the routine dual-write adapter.
 *
 * Extracted from `adapter.ts` to keep that file under the 600-line
 * module-size hard rule (Hard Rule #18). All exports are consumed only
 * by `adapter.ts` — not part of the public module surface.
 *
 * The routine adapter's SET assignments are unaligned
 * (`alignSetColumns: false`), unlike nutrition/fizruk. ON CONFLICT / SET /
 * WHERE are indented at 9 / 11 spaces respectively — preserved here
 * byte-for-byte so the SQL snapshot gate stays green.
 */

import { buildLwwUpsert, type TableSpec } from "@sergeant/dualwrite-core";

// -----------------------------------------------------------------------
// Table specs
// -----------------------------------------------------------------------

const ENTRY_UPSERT_SPEC: TableSpec = {
  table: "routine_entries",
  insertClause: `INSERT INTO routine_entries
           (id, user_id, name, completed_at, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["id"],
  updateColumns: [
    { column: "name" },
    { column: "completed_at" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 9,
  setIndent: 11,
  alignSetColumns: false,
};

const HABIT_UPSERT_SPEC: TableSpec = {
  table: "routine_habits",
  insertClause: `INSERT INTO routine_habits
           (id, user_id, name, emoji, tag_ids_json, category_id,
            archived, paused, recurrence, start_date, end_date,
            time_of_day, reminder_times_json, weekdays_json,
            pause_intervals_json, weekly_target_history_json,
            count_target, count_unit, auto_mark_source,
            created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["id"],
  updateColumns: [
    { column: "name" },
    { column: "emoji" },
    { column: "tag_ids_json" },
    { column: "category_id" },
    { column: "archived" },
    { column: "paused" },
    { column: "recurrence" },
    { column: "start_date" },
    { column: "end_date" },
    { column: "time_of_day" },
    { column: "reminder_times_json" },
    { column: "weekdays_json" },
    { column: "pause_intervals_json" },
    { column: "weekly_target_history_json" },
    { column: "count_target" },
    { column: "count_unit" },
    { column: "auto_mark_source" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 9,
  setIndent: 11,
  alignSetColumns: false,
};

const TAG_UPSERT_SPEC: TableSpec = {
  table: "routine_tags",
  insertClause: `INSERT INTO routine_tags
           (id, user_id, name, scope, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["id"],
  updateColumns: [
    { column: "name" },
    { column: "scope" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 9,
  setIndent: 11,
  alignSetColumns: false,
};

const CATEGORY_UPSERT_SPEC: TableSpec = {
  table: "routine_categories",
  insertClause: `INSERT INTO routine_categories
           (id, user_id, name, emoji, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["id"],
  updateColumns: [
    { column: "name" },
    { column: "emoji" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 9,
  setIndent: 11,
  alignSetColumns: false,
};

const PREFS_UPSERT_SPEC: TableSpec = {
  table: "routine_prefs",
  insertClause: `INSERT INTO routine_prefs (user_id, data_json, updated_at)
         VALUES (?, ?, ?)`,
  conflictTarget: ["user_id"],
  updateColumns: [{ column: "data_json" }, { column: "updated_at" }],
  upsertGuard: "strictly-newer",
  conflictIndent: 9,
  setIndent: 11,
  alignSetColumns: false,
};

const HABIT_ORDER_UPSERT_SPEC: TableSpec = {
  table: "routine_habit_order",
  insertClause: `INSERT INTO routine_habit_order (user_id, order_json, updated_at)
         VALUES (?, ?, ?)`,
  conflictTarget: ["user_id"],
  updateColumns: [{ column: "order_json" }, { column: "updated_at" }],
  upsertGuard: "strictly-newer",
  conflictIndent: 9,
  setIndent: 11,
  alignSetColumns: false,
};

const COMPLETION_NOTE_UPSERT_SPEC: TableSpec = {
  table: "routine_completion_notes",
  insertClause: `INSERT INTO routine_completion_notes
           (user_id, note_key, note, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, NULL)`,
  conflictTarget: ["user_id", "note_key"],
  updateColumns: [
    { column: "note" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 9,
  setIndent: 11,
  alignSetColumns: false,
};

const HABIT_SKIP_UPSERT_SPEC: TableSpec = {
  table: "routine_habit_skips",
  insertClause: `INSERT INTO routine_habit_skips
           (user_id, skip_key, reason, note, at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["user_id", "skip_key"],
  updateColumns: [
    { column: "reason" },
    { column: "note" },
    { column: "at" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 9,
  setIndent: 11,
  alignSetColumns: false,
};

// -----------------------------------------------------------------------
// Pre-built SQL strings
// -----------------------------------------------------------------------

export const ENTRY_UPSERT_SQL = buildLwwUpsert(ENTRY_UPSERT_SPEC);
export const HABIT_UPSERT_SQL = buildLwwUpsert(HABIT_UPSERT_SPEC);
export const TAG_UPSERT_SQL = buildLwwUpsert(TAG_UPSERT_SPEC);
export const CATEGORY_UPSERT_SQL = buildLwwUpsert(CATEGORY_UPSERT_SPEC);
export const PREFS_UPSERT_SQL = buildLwwUpsert(PREFS_UPSERT_SPEC);
export const HABIT_ORDER_UPSERT_SQL = buildLwwUpsert(HABIT_ORDER_UPSERT_SPEC);
export const COMPLETION_NOTE_UPSERT_SQL = buildLwwUpsert(
  COMPLETION_NOTE_UPSERT_SPEC,
);
export const HABIT_SKIP_UPSERT_SQL = buildLwwUpsert(HABIT_SKIP_UPSERT_SPEC);

/**
 * Append-only insert у журнал відміток (W1-ROUTINE-APPEND, стадія 1).
 *
 * `INSERT OR IGNORE`, а НЕ `ON CONFLICT DO UPDATE`: подія незмінна, тож
 * повторна доставка того самого `id` (ретрай write-path-у) має бути
 * тихим no-op-ом, а не перезаписом. Тому й `buildLwwUpsert` тут не
 * використовується — у таблиці нема ні `updated_at`, ні `deleted_at`,
 * і LWW-guard нема на що почепити.
 *
 * AI-DANGER: не «уніфікуй» це з рештою upsert-ів. UPDATE-гілка тут
 * означала б редагування історії.
 *
 * AI-CONTEXT: ОДИН вираз замість «SELECT пари, потім INSERT». Лічильник
 * подій пари (дискримінатор id) і умова «остання подія пари має ІНШИЙ
 * стан» рахуються в тому самому statement, що й вставка, тож паралельні
 * записи (done→undone→done без await) не бачать однакового знімка й не
 * дають двох однакових id. Умова відсікає і повторний холодний старт
 * (останній стан пари вже такий самий). Перша подія пари (n = 0) лишає
 * старий 4-частинний id, далі дописується `|n`. `RETURNING id` віддає
 * фактичний id, з яким викликач пише outbox, тож розбіжності id між
 * SQLite і outbox бути не може. Усі підзапити фільтрують `user_id` і йдуть
 * по індексу `(user_id, habit_id, date_key, occurred_at)` (SEARCH, не SCAN).
 *
 * Параметри: id-префікс (4 частини), 10 полів рядка, 4 ключі пари для
 * `last_state`, 4 для лічильника, новий стан.
 */
export const COMPLETION_EVENT_INSERT_SQL = `INSERT OR IGNORE INTO routine_completion_events
           (id, user_id, habit_id, date_key, state, occurred_at,
            tz_offset_min, day_anchor, source, device_id, created_at)
         SELECT ? || CASE WHEN p.n > 0 THEN '|' || p.n ELSE '' END,
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
           FROM (SELECT COUNT(*) AS n,
                        (SELECT e2.state FROM routine_completion_events e2
                          WHERE e2.user_id = ? AND e2.habit_id = ?
                            AND e2.date_key = ? AND e2.device_id IS ?
                          ORDER BY e2.occurred_at DESC, e2.rowid DESC
                          LIMIT 1) AS last_state
                   FROM routine_completion_events e
                  WHERE e.user_id = ? AND e.habit_id = ?
                    AND e.date_key = ? AND e.device_id IS ?) p
          WHERE p.last_state IS NOT ?
         RETURNING id`;

// Routine's soft-delete SQL keeps its own layout (SET on its own line, one
// `AND` per line) — the generic `buildDelete` emits a single-line WHERE, so
// this shape is hand-written to stay byte-identical to the snapshot.
export const ENTRY_SOFT_DELETE_SQL = `UPDATE routine_entries
            SET deleted_at = ?, updated_at = ?
          WHERE id = ?
            AND user_id = ?
            AND updated_at < ?`;
export const HABIT_SOFT_DELETE_SQL = `UPDATE routine_habits
            SET deleted_at = ?, updated_at = ?
          WHERE id = ?
            AND user_id = ?
            AND updated_at < ?`;
export const TAG_SOFT_DELETE_SQL = `UPDATE routine_tags
            SET deleted_at = ?, updated_at = ?
          WHERE id = ?
            AND user_id = ?
            AND updated_at < ?`;
export const CATEGORY_SOFT_DELETE_SQL = `UPDATE routine_categories
            SET deleted_at = ?, updated_at = ?
          WHERE id = ?
            AND user_id = ?
            AND updated_at < ?`;
export const COMPLETION_NOTE_SOFT_DELETE_SQL = `UPDATE routine_completion_notes
            SET deleted_at = ?, updated_at = ?
          WHERE user_id = ?
            AND note_key = ?
            AND updated_at < ?`;
export const HABIT_SKIP_SOFT_DELETE_SQL = `UPDATE routine_habit_skips
            SET deleted_at = ?, updated_at = ?
          WHERE user_id = ?
            AND skip_key = ?
            AND updated_at < ?`;
