import { habitSkipKey, type RoutineState } from "@sergeant/routine-domain";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

/**
 * Parity probe for the Routine SQLite dual-write layer.
 *
 * Stage 8 §3 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md` defines a
 * `<module>.sqlite.dualwrite.parity` decision-gate metric: whenever
 * the LS-derived state and the SQLite-derived state should be
 * identical (which is the steady-state invariant once the dual-write
 * `applied` outcome returns success), they are compared and a
 * `recordParityCheck` tick is emitted on the global Sentry scope.
 *
 * **Stage 10 / PR #070r-dualwrite** extends the probe from the
 * completions-only comparison (routine_entries id-set) to all 7 new
 * tables:
 *
 *   - `routine_habits` (id-set parity)
 *   - `routine_tags` (id-set parity)
 *   - `routine_categories` (id-set parity)
 *   - `routine_prefs` (JSON blob parity)
 *   - `routine_habit_order` (JSON array parity)
 *   - `routine_completion_notes` (note-key set parity)
 *
 * The probe is best-effort: it must NEVER throw, and any read failure
 * is surfaced as a `read.fallback` — distinct from a real parity
 * mismatch — so triage can tell `SELECT failing` apart from `LS and
 * SQLite genuinely disagree`. The orchestrator implements that
 * distinction.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- sqlite row optional chaining; rename-only */

interface ParityProbeOutcome {
  result: "match" | "mismatch";
  details: Record<string, unknown>;
}

/**
 * Read the active Routine state from SQLite for `userId` and compare
 * it to the LS-derived `next`. All entity classes are compared by
 * id-set cardinality; singleton tables (prefs, habit_order) are
 * compared by JSON equality.
 *
 * The function may throw if any SQLite read fails. The caller is
 * expected to catch and route that to `recordReadFallback` rather
 * than `recordParityCheck("…", "mismatch", …)` — see `./index.ts`.
 */
export async function probeRoutineParity(
  client: SqliteMigrationClient,
  userId: string,
  next: RoutineState,
): Promise<ParityProbeOutcome> {
  // --- Completions (routine_entries) ---
  const completionsDiff = await probeCompletions(client, userId, next);

  // --- Habits (routine_habits) ---
  const habitsDiff = await probeIdSet(
    client,
    "routine_habits",
    userId,
    next.habits.map((h) => h.id),
  );

  // --- Tags (routine_tags) ---
  const tagsDiff = await probeIdSet(
    client,
    "routine_tags",
    userId,
    next.tags.map((t) => t.id),
  );

  // --- Categories (routine_categories) ---
  const categoriesDiff = await probeIdSet(
    client,
    "routine_categories",
    userId,
    next.categories.map((c) => c.id),
  );

  // --- Completion notes (routine_completion_notes) ---
  const notesDiff = await probeNotes(client, userId, next);

  // --- Prefs (routine_prefs) — JSON blob equality ---
  const prefsDiff = await probePrefs(client, userId, next);

  // --- Habit order (routine_habit_order) — JSON array equality ---
  const orderDiff = await probeHabitOrder(client, userId, next);

  // --- Skips (routine_habit_skips) і лічильники (routine_habit_counts) ---
  const skipsDiff = await probeSkips(client, userId, next);
  const countsDiff = await probeCounts(client, userId, next);

  const allMatch =
    completionsDiff.match &&
    skipsDiff.match &&
    countsDiff.match &&
    habitsDiff.match &&
    tagsDiff.match &&
    categoriesDiff.match &&
    notesDiff.match &&
    prefsDiff.match &&
    orderDiff.match;

  const details: Record<string, unknown> = {
    completions: completionsDiff.details,
    habits: habitsDiff.details,
    tags: tagsDiff.details,
    categories: categoriesDiff.details,
    notes: notesDiff.details,
    prefs: prefsDiff.details,
    order: orderDiff.details,
    skips: skipsDiff.details,
    counts: countsDiff.details,
  };

  return { result: allMatch ? "match" : "mismatch", details };
}

// -----------------------------------------------------------------------
// Completions (routine_entries) — carried over from the pre-Stage 10 probe
// -----------------------------------------------------------------------

interface DiffResult {
  match: boolean;
  details: Record<string, unknown>;
}

async function probeCompletions(
  client: SqliteMigrationClient,
  userId: string,
  next: RoutineState,
): Promise<DiffResult> {
  const rows = await client.all<{ id: string }>(
    `SELECT id FROM routine_entries
       WHERE user_id = ? AND deleted_at IS NULL`,
    [userId],
  );

  const sqliteSet = new Set<string>();
  for (const row of rows) {
    const sep = row.id.indexOf(":");
    if (sep <= 0 || sep === row.id.length - 1) continue;
    const dateKey = row.id.slice(sep + 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    sqliteSet.add(row.id);
  }

  const lsSet = buildExpectedCompletionSet(next.completions);
  return compareIdSets(lsSet, sqliteSet);
}

// -----------------------------------------------------------------------
// Generic id-set probe (habits, tags, categories)
// -----------------------------------------------------------------------

async function probeIdSet(
  client: SqliteMigrationClient,
  table: string,
  userId: string,
  lsIds: string[],
): Promise<DiffResult> {
  const rows = await client.all<{ id: string }>(
    `SELECT id FROM ${table}
       WHERE user_id = ? AND deleted_at IS NULL`,
    [userId],
  );
  const sqliteSet = new Set<string>();
  for (const row of rows) {
    if (typeof row.id === "string" && row.id.length > 0) sqliteSet.add(row.id);
  }
  const lsSet = new Set(lsIds);
  return compareIdSets(lsSet, sqliteSet);
}

// -----------------------------------------------------------------------
// Completion notes (routine_completion_notes) — compare by note_key set
// -----------------------------------------------------------------------

async function probeNotes(
  client: SqliteMigrationClient,
  userId: string,
  next: RoutineState,
): Promise<DiffResult> {
  const rows = await client.all<{ note_key: string }>(
    `SELECT note_key FROM routine_completion_notes
       WHERE user_id = ? AND deleted_at IS NULL`,
    [userId],
  );
  const sqliteSet = new Set<string>();
  for (const row of rows) sqliteSet.add(row.note_key);

  const lsNotes = next.completionNotes ?? {};
  const lsSet = new Set<string>();
  for (const [key, val] of Object.entries(lsNotes)) {
    if (typeof val === "string" && val.trim() !== "") lsSet.add(key);
  }

  return compareIdSets(lsSet, sqliteSet);
}

// -----------------------------------------------------------------------
// Prefs (routine_prefs) — JSON blob equality
// -----------------------------------------------------------------------

async function probePrefs(
  client: SqliteMigrationClient,
  userId: string,
  next: RoutineState,
): Promise<DiffResult> {
  const rows = await client.all<{ data_json: string }>(
    `SELECT data_json FROM routine_prefs WHERE user_id = ?`,
    [userId],
  );
  const sqliteJson = rows.length > 0 ? rows[0]!.data_json : "{}";
  const lsJson = JSON.stringify(next.prefs ?? {});
  const match = sqliteJson === lsJson;
  return {
    match,
    details: match
      ? { equal: true }
      : { lsLen: lsJson.length, sqliteLen: sqliteJson.length },
  };
}

// -----------------------------------------------------------------------
// Habit order (routine_habit_order) — JSON array equality
// -----------------------------------------------------------------------

async function probeHabitOrder(
  client: SqliteMigrationClient,
  userId: string,
  next: RoutineState,
): Promise<DiffResult> {
  const rows = await client.all<{ order_json: string }>(
    `SELECT order_json FROM routine_habit_order WHERE user_id = ?`,
    [userId],
  );
  const sqliteJson = rows.length > 0 ? rows[0]!.order_json : "[]";
  const lsJson = JSON.stringify(next.habitOrder ?? []);
  const match = sqliteJson === lsJson;
  return {
    match,
    details: match
      ? { equal: true }
      : { lsLen: lsJson.length, sqliteLen: sqliteJson.length },
  };
}

// -----------------------------------------------------------------------
// Skips (routine_habit_skips) і лічильники (routine_habit_counts)
// -----------------------------------------------------------------------

async function probeSkips(
  client: SqliteMigrationClient,
  userId: string,
  next: RoutineState,
): Promise<DiffResult> {
  const rows = await client.all<{ skip_key: string }>(
    `SELECT skip_key FROM routine_habit_skips
       WHERE user_id = ? AND deleted_at IS NULL`,
    [userId],
  );
  const sqliteSet = new Set<string>();
  for (const row of rows) sqliteSet.add(row.skip_key);
  const lsSet = new Set<string>();
  for (const [habitId, days] of Object.entries(next.skips ?? {})) {
    for (const dateKey of Object.keys(days)) {
      lsSet.add(habitSkipKey(habitId, dateKey));
    }
  }
  return compareIdSets(lsSet, sqliteSet);
}

async function probeCounts(
  client: SqliteMigrationClient,
  userId: string,
  next: RoutineState,
): Promise<DiffResult> {
  // Нулі домен відкидає при нормалізації, тож у стані лише додатні кроки.
  const rows = await client.all<{ habit_id: string; date_key: string }>(
    `SELECT habit_id, date_key FROM routine_habit_counts
       WHERE user_id = ? AND deleted_at IS NULL AND count > 0`,
    [userId],
  );
  const sqliteSet = new Set<string>();
  for (const row of rows) sqliteSet.add(`${row.habit_id}:${row.date_key}`);
  const lsSet = new Set<string>();
  for (const [habitId, days] of Object.entries(next.counts ?? {})) {
    for (const [dateKey, n] of Object.entries(days)) {
      if (n > 0) lsSet.add(`${habitId}:${dateKey}`);
    }
  }
  return compareIdSets(lsSet, sqliteSet);
}

// -----------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------

function buildExpectedCompletionSet(
  completions: Record<string, string[]> | undefined,
): Set<string> {
  const out = new Set<string>();
  if (!completions || typeof completions !== "object") return out;
  for (const [habitId, dateKeys] of Object.entries(completions)) {
    if (!Array.isArray(dateKeys)) continue;
    for (const dk of dateKeys) {
      if (typeof dk !== "string" || dk.length === 0) continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) continue;
      out.add(`${habitId}:${dk}`);
    }
  }
  return out;
}

function compareIdSets(lsSet: Set<string>, sqliteSet: Set<string>): DiffResult {
  if (lsSet.size === sqliteSet.size) {
    let allMatch = true;
    for (const key of lsSet) {
      if (!sqliteSet.has(key)) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      return {
        match: true,
        details: { ls: lsSet.size, sqlite: sqliteSet.size },
      };
    }
  }

  let lsOnly = 0;
  let sqliteOnly = 0;
  for (const key of lsSet) if (!sqliteSet.has(key)) lsOnly += 1;
  for (const key of sqliteSet) if (!lsSet.has(key)) sqliteOnly += 1;

  return {
    match: false,
    details: {
      ls: lsSet.size,
      sqlite: sqliteSet.size,
      lsOnly,
      sqliteOnly,
    },
  };
}
