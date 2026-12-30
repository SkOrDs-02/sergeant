/**
 * SQLite-backed read path for Фізрук (workouts / items / sets,
 * custom exercises, measurements).
 *
 * Stage 4 PR #029 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. When the
 * `feature.fizruk.sqlite_v2.read_sqlite` flag is on, the public hooks
 * (`useWorkouts`, `useExerciseCatalog`, `useMeasurements`) overlay
 * their state from this cache instead of from the LS blob. LS writes
 * still happen — they remain as a safety net during the cutover (PR
 * #029 cuts over reads only; PR #030 drops the LS path).
 *
 * Mirror of `apps/web/src/modules/routine/lib/sqliteReader.ts`. The
 * cache is a plain JS object so the merge into the React state is a
 * single object-spread on every read.
 */

import type { ExerciseMeasure } from "@sergeant/fizruk-domain/domain";
import {
  EXERCISE_PREFS_SELECT_SQL,
  rowsToExercisePrefs,
  type ExercisePrefRow,
} from "./sqliteReader.exercisePrefs";
import {
  EXERCISE_ALIASES_SELECT_SQL,
  rowsToExerciseAliases,
  type ExerciseAliasRow,
} from "./sqliteReader.exerciseAliases";
import {
  EXERCISE_NOTES_SELECT_SQL,
  rowsToExerciseNotes,
  type ExerciseNoteRow,
} from "./sqliteReader.exerciseNotes";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import type {
  ChecklistItem,
  Workout,
  WorkoutItem,
  WorkoutGroup,
  WorkoutWellbeing,
} from "@sergeant/fizruk-domain/domain";
import {
  parseProgramRun,
  type FizrukData,
  type ProgramRun,
} from "@sergeant/fizruk-domain";
import {
  isExerciseMeasure,
  normalizeWorkoutProgramRef,
} from "@sergeant/fizruk-domain/domain";
import {
  rowToWorkoutSet,
  WORKOUT_SETS_SELECT_SQL,
  type WorkoutSetRow,
} from "./sqliteReader.sets";
import type { MeasurementEntry } from "../hooks/useMeasurements";

type RawExerciseDef = FizrukData.RawExerciseDef;
type ActivityDef = FizrukData.ActivityDef;

/**
 * Stage 12 / PR #070f-dualwrite — minimal cache shapes for the new
 * tables. The hook-side TypeScript types live alongside the hooks
 * themselves; the cache only needs the structural shape used by both
 * the LS-compat React state and the `extract*Snapshot` helpers in
 * `fizrukDualWriteState.ts`.
 */
export interface CachedDailyLogEntry {
  id: string;
  at: string;
  weightKg: number | null;
  sleepHours: number | null;
  energyLevel: number | null;
  /** Coalesced from `mood` (DB column). The web hook also reads it as `moodScore`. */
  moodScore: number | null;
  note: string;
}

export interface CachedMonthlyPlanState {
  reminderEnabled: boolean;
  reminderHour: number;
  reminderMinute: number;
  days: Record<string, { templateId: string }>;
}

/**
 * Активна тренувальна програма (singleton `fizruk_programs`). Каталог програм
 * - це код (`BUILTIN_PROGRAMS`), а не стан користувача: у кеші лише id.
 */
export interface CachedProgramsState {
  activeProgramId: string | null;
  /** Проходження програми (міграція 193); без нього тижні від релізу. */
  run?: ProgramRun | null;
}

export interface CachedWorkoutTemplate {
  id: string;
  name: string;
  exerciseIds: string[];
  groups: unknown[];
  updatedAt: string;
  lastUsedAt?: string | null;
}

/** Injury mark as stored locally. `clearedAt === null` = still active. */
export interface CachedInjury {
  id: string;
  site: string;
  startedAt: string;
  clearedAt: string | null;
  note: string;
}

export interface SqliteFizrukCache {
  /** Workouts ordered newest-first by `startedAt`. */
  workouts: Workout[];
  /** Найновіша мітка рядків, які видаляються разом із тренуванням. */
  workoutVersions?: ReadonlyMap<string, string>;
  /** Custom exercises (additions on top of the static catalogue). */
  customExercises: RawExerciseDef[];
  /** Свої заняття для короткого запису (доповнення до вбудованого каталогу). */
  customActivities: ActivityDef[];
  /** Body / wellbeing measurements ordered newest-first by `at`. */
  measurements: MeasurementEntry[];
  /**
   * Daily-log entries ordered newest-first by `at`. Stage 12 /
   * PR #070f-dualwrite. Empty array means «no rows yet».
   */
  dailyLog: CachedDailyLogEntry[];
  /**
   * Singleton monthly-plan document. `null` means «no row in
   * `fizruk_monthly_plan` yet» — consumers should treat that as the
   * default-empty state. Stage 12 / PR #070f-dualwrite.
   */
  monthlyPlan: CachedMonthlyPlanState | null;
  /**
   * Singleton `fizruk_programs`. `null` = «рядка ще немає» (програму не
   * обирали на жодному пристрої, або pull ще не приїхав). data-39.
   */
  programs: CachedProgramsState | null;
  /**
   * Workout templates ordered newest-first by `updatedAt`. Stage 12 /
   * PR #070f-dualwrite. Empty array means «no template rows yet».
   */
  workoutTemplates: CachedWorkoutTemplate[];
  /**
   * Injury marks ordered newest-first by `startedAt`. Includes CLEARED
   * marks — the history screen shows them, and `activeInjurySites` is what
   * filters down to the blocking set (ADR-0083). Filtering here instead
   * would make "зняти позначку" indistinguishable from "видалити".
   */
  injuries: CachedInjury[];
  /** Памʼять типу виміру: id вправи → тип, обраний людиною (міграція 173). */
  exercisePrefs?: Record<string, ExerciseMeasure>;
  /** Памʼять зіставлень: нормалізована назва зі скріна → id вправи (міграція 185). */
  exerciseAliases?: Record<string, string>;
  /** Нотатки людини: id вправи → текст (міграція 192). */
  exerciseNotes?: Record<string, string>;
  /** ISO timestamp of the last successful refresh, or null. */
  refreshedAt: string | null;
}

const EMPTY_CACHE: SqliteFizrukCache = {
  workouts: [],
  customExercises: [],
  customActivities: [],
  measurements: [],
  dailyLog: [],
  monthlyPlan: null,
  programs: null,
  workoutTemplates: [],
  injuries: [],
  exercisePrefs: {},
  exerciseAliases: {},
  exerciseNotes: {},
  refreshedAt: null,
};

let cache: SqliteFizrukCache = { ...EMPTY_CACHE };

// DCRUD-007b (mirror of finyk/sqliteReader.ts): concurrent refreshes
// resolve last-writer-wins on `cache`; a refresh that started before a
// local mutation but finished after the writer-queue's refresh used to
// clobber the newer snapshot and escalate into a spurious diff-delete.
// A refresh publishes only while no later-started refresh has published.
let refreshSeq = 0;
let publishedSeq = 0;

/** Returns the current cached fizruk state (sync, zero-cost). */
export function getCachedFizrukSqliteState(): SqliteFizrukCache {
  return cache;
}

interface WorkoutRow {
  id: string;
  started_at: string;
  ended_at: string | null;
  note: string | null;
  groups_json: string | null;
  warmup_json: string | null;
  cooldown_json: string | null;
  wellbeing_json: string | null;
  kcal_burned: number | null;
  program_id: string | null;
  program_slot: number | null;
  [key: string]: unknown;
}

interface WorkoutItemRow {
  id: string;
  workout_id: string;
  exercise_id: string | null;
  name_uk: string | null;
  primary_group: string | null;
  muscles_primary: string | null;
  muscles_secondary: string | null;
  type: string | null;
  duration_sec: number | null;
  distance_m: number | null;
  chosen_variant: string | null;
  measure?: string | null;
  sort_order: number | null;
  [key: string]: unknown;
}

interface CustomExerciseRow {
  id: string;
  data_json: string | null;
  [key: string]: unknown;
}

interface CustomActivityRow {
  id: string;
  data_json: string | null;
  [key: string]: unknown;
}

interface MeasurementRow {
  id: string;
  measured_at: string;
  weight_kg: number | null;
  waist_cm: number | null;
  chest_cm: number | null;
  hips_cm: number | null;
  bicep_cm: number | null;
  body_fat_pct: number | null;
  neck_cm: number | null;
  bicep_l_cm: number | null;
  bicep_r_cm: number | null;
  forearm_l_cm: number | null;
  forearm_r_cm: number | null;
  thigh_l_cm: number | null;
  thigh_r_cm: number | null;
  calf_l_cm: number | null;
  calf_r_cm: number | null;
  sleep_hours: number | null;
  energy_level: number | null;
  mood: number | null;
  [key: string]: unknown;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (raw == null) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed as T;
  } catch {
    return fallback;
  }
}

function rowToWorkout(
  row: WorkoutRow,
  itemsByWorkout: Map<string, WorkoutItem[]>,
): Workout {
  return {
    id: row.id,
    startedAt: row.started_at,
    endedAt: row.ended_at ?? null,
    note: row.note ?? "",
    groups: safeParseJson<WorkoutGroup[]>(row.groups_json, []),
    warmup: row.warmup_json
      ? safeParseJson<ChecklistItem[]>(row.warmup_json, [])
      : null,
    cooldown: row.cooldown_json
      ? safeParseJson<ChecklistItem[]>(row.cooldown_json, [])
      : null,
    // AI-DANGER: `wellbeing_json` читалось у SELECT і писалось адаптером,
    // але сюди НЕ доїжджало — тобто «енергія 4 / настрій 4» з аркуша
    // фінішу зникали, щойно сторінка перечитувала тренування з SQLite, і
    // збережене заняття показувало саммарі без самопочуття (браузерне QA
    // 2026-08-23). Поле опційне в `Workout`, тож мовчазна втрата не
    // ламала ані типи, ані тести — лише продукт.
    wellbeing: row.wellbeing_json
      ? safeParseJson<WorkoutWellbeing | null>(row.wellbeing_json, null)
      : null,
    items: itemsByWorkout.get(row.id) ?? [],
    ...(row.kcal_burned != null ? { kcalBurned: row.kcal_burned } : {}),
    ...programRefFromRow(row),
  };
}

/** Пара колонок → `programRef`; половина пари чи сміття = поза програмою. */
function programRefFromRow(row: WorkoutRow): Pick<Workout, "programRef"> {
  const ref = normalizeWorkoutProgramRef(row.program_id, row.program_slot);
  return ref && ref !== "invalid" ? { programRef: ref } : {};
}

function rowToWorkoutItem(
  row: WorkoutItemRow,
  setsByItem: Map<string, WorkoutItem["sets"]>,
): WorkoutItem {
  const type =
    row.type === "distance" || row.type === "time" || row.type === "strength"
      ? row.type
      : "strength";
  const item: WorkoutItem = {
    id: row.id,
    exerciseId: row.exercise_id ?? "",
    nameUk: row.name_uk ?? "",
    primaryGroup: row.primary_group ?? "",
    musclesPrimary: safeParseJson<string[]>(row.muscles_primary, []),
    musclesSecondary: safeParseJson<string[]>(row.muscles_secondary, []),
    type,
  };
  const sets = setsByItem.get(row.id);
  if (sets && sets.length > 0) item.sets = sets;
  if (row.duration_sec != null) item.durationSec = row.duration_sec;
  if (row.distance_m != null) item.distanceM = row.distance_m;
  if (isExerciseMeasure(row.measure)) item.measure = row.measure;
  // AI-DANGER: без цього рядка колонка читалась би у SELECT і не доїжджала
  // в `Workout` — рівно той сценарій, який нижче описаний для
  // `wellbeing_json`. Лічильник трьох полегшень тоді завжди дорівнює нулю,
  // а типи й тести лишаються зеленими.
  if (
    row.chosen_variant === "planned" ||
    row.chosen_variant === "easier" ||
    row.chosen_variant === "harder"
  ) {
    item.chosenVariant = row.chosen_variant;
  }
  return item;
}

function rowToCustomExercise(row: CustomExerciseRow): RawExerciseDef | null {
  if (!row.data_json) return null;
  const parsed = safeParseJson<RawExerciseDef | null>(row.data_json, null);
  if (!parsed || typeof parsed !== "object") return null;
  return { ...parsed, id: row.id };
}

function rowToCustomActivity(row: CustomActivityRow): ActivityDef | null {
  if (!row.data_json) return null;
  const parsed = safeParseJson<ActivityDef | null>(row.data_json, null);
  if (!parsed || typeof parsed !== "object") return null;
  return { ...parsed, id: row.id };
}

function rowToMeasurement(row: MeasurementRow): MeasurementEntry {
  const entry: MeasurementEntry = { id: row.id, at: row.measured_at };
  if (row.weight_kg != null) entry["weightKg"] = row.weight_kg;
  if (row.body_fat_pct != null) entry["bodyFatPct"] = row.body_fat_pct;
  if (row.neck_cm != null) entry["neckCm"] = row.neck_cm;
  if (row.waist_cm != null) entry["waistCm"] = row.waist_cm;
  if (row.chest_cm != null) entry["chestCm"] = row.chest_cm;
  if (row.hips_cm != null) entry["hipsCm"] = row.hips_cm;
  // Сторони мають власні колонки з міграції 008. `bicep_cm` лишається
  // зведеним значенням доменного/мобільного реєстру і працює фолбеком для
  // рядків, записаних ДО 008 (нові колонки там NULL) — інакше історія
  // замірів на пристрої, який щойно оновився, показала б порожній біцепс.
  if (row.bicep_l_cm != null) entry["bicepLCm"] = row.bicep_l_cm;
  else if (row.bicep_cm != null) entry["bicepLCm"] = row.bicep_cm;
  if (row.bicep_r_cm != null) entry["bicepRCm"] = row.bicep_r_cm;
  else if (row.bicep_cm != null) entry["bicepRCm"] = row.bicep_cm;
  if (row.forearm_l_cm != null) entry["forearmLCm"] = row.forearm_l_cm;
  if (row.forearm_r_cm != null) entry["forearmRCm"] = row.forearm_r_cm;
  if (row.thigh_l_cm != null) entry["thighLCm"] = row.thigh_l_cm;
  if (row.thigh_r_cm != null) entry["thighRCm"] = row.thigh_r_cm;
  if (row.calf_l_cm != null) entry["calfLCm"] = row.calf_l_cm;
  if (row.calf_r_cm != null) entry["calfRCm"] = row.calf_r_cm;
  if (row.sleep_hours != null) entry["sleepHours"] = row.sleep_hours;
  if (row.energy_level != null) entry["energyLevel"] = row.energy_level;
  if (row.mood != null) entry["mood"] = row.mood;
  return entry;
}

// Stage 12 / PR #070f-dualwrite — row shapes for the new tables.
interface DailyLogRow {
  id: string;
  at: string;
  weight_kg: number | null;
  sleep_hours: number | null;
  energy_level: number | null;
  mood: number | null;
  note: string | null;
  [key: string]: unknown;
}

interface MonthlyPlanRow {
  data_json: string | null;
  [key: string]: unknown;
}

interface ProgramsRow {
  active_program_id: string | null;
  program_run: string | null;
  [key: string]: unknown;
}

interface WorkoutTemplateRow {
  id: string;
  name: string | null;
  exercise_ids_json: string | null;
  groups_json: string | null;
  updated_at: string | null;
  last_used_at: string | null;
  [key: string]: unknown;
}

function rowToDailyLog(row: DailyLogRow): CachedDailyLogEntry {
  return {
    id: row.id,
    at: row.at,
    weightKg: row.weight_kg ?? null,
    sleepHours: row.sleep_hours ?? null,
    energyLevel: row.energy_level ?? null,
    moodScore: row.mood ?? null,
    note: row.note ?? "",
  };
}

function rowToWorkoutTemplate(row: WorkoutTemplateRow): CachedWorkoutTemplate {
  return {
    id: row.id,
    name: row.name ?? "",
    exerciseIds: safeParseJson<string[]>(row.exercise_ids_json, []),
    groups: safeParseJson<unknown[]>(row.groups_json, []),
    updatedAt: row.updated_at ?? "",
    lastUsedAt: row.last_used_at ?? null,
  };
}

interface InjuryRow {
  id: string;
  site: string;
  started_at: string | null;
  cleared_at: string | null;
  note: string | null;
  [key: string]: unknown;
}

function rowToInjury(row: InjuryRow): CachedInjury {
  return {
    id: row.id,
    site: row.site,
    startedAt: row.started_at ?? "",
    // Normalized to `null` so the dual-write diff never sees `undefined`
    // and emits a phantom op.
    clearedAt: row.cleared_at ?? null,
    note: row.note ?? "",
  };
}

function rowToPrograms(
  row: ProgramsRow | undefined,
): CachedProgramsState | null {
  if (!row) return null;
  const run = parseProgramRun(row.program_run);
  return {
    activeProgramId:
      typeof row.active_program_id === "string" &&
      row.active_program_id.length > 0
        ? row.active_program_id
        : null,
    ...(run ? { run } : {}),
  };
}

function rowToMonthlyPlan(
  row: MonthlyPlanRow | undefined,
): CachedMonthlyPlanState | null {
  if (!row || !row.data_json) return null;
  try {
    const parsed = JSON.parse(row.data_json) as Partial<CachedMonthlyPlanState>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      reminderEnabled: parsed.reminderEnabled !== false,
      reminderHour: Number.isFinite(parsed.reminderHour)
        ? Math.max(0, Math.min(23, parsed.reminderHour ?? 18))
        : 18,
      reminderMinute: Number.isFinite(parsed.reminderMinute)
        ? Math.max(0, Math.min(59, parsed.reminderMinute ?? 0))
        : 0,
      days:
        parsed.days && typeof parsed.days === "object"
          ? (parsed.days as Record<string, { templateId: string }>)
          : {},
    };
  } catch {
    return null;
  }
}

/**
 * Refresh the fizruk cache from the local SQLite tables. Reads all
 * active (non-tombstoned) rows for `userId`, joins items↔sets, and
 * sorts the result so the hook output matches the LS shape.
 */
export async function refreshFizrukSqliteState(
  client: SqliteMigrationClient,
  userId: string,
): Promise<SqliteFizrukCache> {
  const seq = ++refreshSeq;
  const [
    workoutRows,
    itemRows,
    setRows,
    customRows,
    customActivityRows,
    measurementRows,
    dailyLogRows,
    monthlyPlanRows,
    programsRows,
    workoutTemplateRows,
    injuryRows,
    exercisePrefRows,
    exerciseAliasRows,
    exerciseNoteRows,
  ] = await Promise.all([
    client.all<WorkoutRow>(
      `SELECT id, started_at, ended_at, note, groups_json,
              warmup_json, cooldown_json, wellbeing_json, kcal_burned,
              program_id, program_slot, updated_at
         FROM fizruk_workouts
        WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY started_at DESC`,
      [userId],
    ),
    client.all<WorkoutItemRow>(
      `SELECT id, workout_id, exercise_id, name_uk, primary_group,
              muscles_primary, muscles_secondary, type,
              duration_sec, distance_m, chosen_variant, measure, sort_order, updated_at
         FROM fizruk_workout_items
        WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY workout_id ASC, sort_order ASC, id ASC`,
      [userId],
    ),
    client.all<WorkoutSetRow>(WORKOUT_SETS_SELECT_SQL, [userId]),
    client.all<CustomExerciseRow>(
      `SELECT id, data_json
         FROM fizruk_custom_exercises
        WHERE user_id = ? AND deleted_at IS NULL`,
      [userId],
    ),
    client.all<CustomActivityRow>(
      `SELECT id, data_json
         FROM fizruk_custom_activities
        WHERE user_id = ? AND deleted_at IS NULL`,
      [userId],
    ),
    client.all<MeasurementRow>(
      `SELECT id, measured_at, weight_kg, waist_cm, chest_cm, hips_cm,
              bicep_cm, body_fat_pct, neck_cm, bicep_l_cm, bicep_r_cm,
              forearm_l_cm, forearm_r_cm, thigh_l_cm, thigh_r_cm,
              calf_l_cm, calf_r_cm, sleep_hours, energy_level, mood
         FROM fizruk_measurements
        WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY measured_at DESC`,
      [userId],
    ),
    client.all<DailyLogRow>(
      `SELECT id, entry_at AS at, weight_kg, sleep_hours, energy_level, mood, note
         FROM fizruk_daily_log
        WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY entry_at DESC, id ASC`,
      [userId],
    ),
    client.all<MonthlyPlanRow>(
      `SELECT data_json FROM fizruk_monthly_plan WHERE user_id = ?`,
      [userId],
    ),
    client.all<ProgramsRow>(
      `SELECT active_program_id, program_run FROM fizruk_programs WHERE user_id = ?`,
      [userId],
    ),
    client.all<WorkoutTemplateRow>(
      `SELECT id, name, exercise_ids_json, groups_json,
              updated_at, last_used_at
         FROM fizruk_workout_templates
        WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY updated_at DESC, id ASC`,
      [userId],
    ),
    client.all<InjuryRow>(
      `SELECT id, site, started_at, cleared_at, note
         FROM fizruk_injuries
        WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY started_at DESC, id ASC`,
      [userId],
    ),
    client.all<ExercisePrefRow>(EXERCISE_PREFS_SELECT_SQL, [userId]),
    client.all<ExerciseAliasRow>(EXERCISE_ALIASES_SELECT_SQL, [userId]),
    client.all<ExerciseNoteRow>(EXERCISE_NOTES_SELECT_SQL, [userId]),
  ]);

  // Операція видаляє все дерево. Враховуємо також незалежні зміни
  // підходів та вправ з іншого пристрою, без додаткових читань SQLite.
  const itemVersions = new Map<string, string>();
  const workoutVersions = new Map<string, string>();
  function rememberLatest(
    versions: Map<string, string>,
    id: string,
    ts: unknown,
  ) {
    if (typeof ts === "string" && ts > (versions.get(id) ?? ""))
      versions.set(id, ts);
  }
  // Build sets-by-item map first.
  const setsByItem = new Map<string, WorkoutItem["sets"]>();
  for (const row of setRows) {
    const arr = setsByItem.get(row.workout_item_id) ?? [];
    rememberLatest(itemVersions, row.workout_item_id, row["updated_at"]);
    arr.push(rowToWorkoutSet(row));
    setsByItem.set(row.workout_item_id, arr);
  }

  // Build items-by-workout map.
  const itemsByWorkout = new Map<string, WorkoutItem[]>();
  for (const row of itemRows) {
    const arr = itemsByWorkout.get(row.workout_id) ?? [];
    rememberLatest(workoutVersions, row.workout_id, row["updated_at"]);
    rememberLatest(workoutVersions, row.workout_id, itemVersions.get(row.id));
    arr.push(rowToWorkoutItem(row, setsByItem));
    itemsByWorkout.set(row.workout_id, arr);
  }

  const workouts = workoutRows.map((row) => {
    rememberLatest(workoutVersions, row.id, row["updated_at"]);
    return rowToWorkout(row, itemsByWorkout);
  });
  const customExercises = customRows
    .map(rowToCustomExercise)
    .filter((x): x is RawExerciseDef => x !== null);
  const customActivities = customActivityRows
    .map(rowToCustomActivity)
    .filter((x): x is ActivityDef => x !== null);
  const measurements = measurementRows.map(rowToMeasurement);
  const dailyLog = dailyLogRows.map(rowToDailyLog);
  const monthlyPlan = rowToMonthlyPlan(monthlyPlanRows[0]);
  const programs = rowToPrograms(programsRows[0]);
  const workoutTemplates = workoutTemplateRows.map(rowToWorkoutTemplate);
  const injuries = injuryRows.map(rowToInjury);

  if (seq <= publishedSeq) return cache;
  publishedSeq = seq;
  cache = {
    workouts,
    workoutVersions,
    customExercises,
    customActivities,
    measurements,
    dailyLog,
    monthlyPlan,
    programs,
    workoutTemplates,
    injuries,
    exercisePrefs: rowsToExercisePrefs(exercisePrefRows),
    exerciseAliases: rowsToExerciseAliases(exerciseAliasRows),
    exerciseNotes: rowsToExerciseNotes(exerciseNoteRows),
    // eslint-disable-next-line no-restricted-syntax -- cache-freshness stamp: UTC wall-clock instant, not a Kyiv day boundary
    refreshedAt: new Date().toISOString(),
  };
  return cache;
}

/** Reset cache — used by tests and when the flag is toggled off. */
export function clearFizrukSqliteCache(): void {
  cache = { ...EMPTY_CACHE };
  refreshSeq = 0;
  publishedSeq = 0;
}

/**
 * Test helper: seed the cache directly without running migrations /
 * SQLite queries. The provided fields override the empty defaults and
 * the cache is marked as refreshed (`refreshedAt`) so consumers treat
 * it as warm.
 *
 * Stage 8 PR #057f-tombstone — used by hook tests now that the
 * load/persist surface reads from this cache instead of LS.
 */
export function __setFizrukSqliteCacheForTests(
  partial: Partial<SqliteFizrukCache>,
): void {
  cache = {
    ...EMPTY_CACHE,
    // eslint-disable-next-line no-restricted-syntax -- cache-freshness stamp: UTC wall-clock instant, not a Kyiv day boundary
    refreshedAt: new Date().toISOString(),
    ...partial,
  };
}
