/**
 * Mobile Fizruk — full-backup payload helpers.
 *
 * Stage 13 PR #071 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md` — mobile
 * mirror of `apps/web/src/modules/fizruk/lib/fizrukStorage.ts`'s
 * `buildFizrukFullBackupPayload` / `applyFizrukFullBackupPayload`.
 *
 * After Stage 8 PR #057f-tombstone (workouts / custom-exercises /
 * measurements) and Stage 12 PR #057f-tombstone-mobile-stage12
 * (daily-log / monthly-plan / workout-templates), the corresponding
 * MMKV slots are empty on mobile — the residual-import drained them
 * into SQLite once and the keys are deleted. Reading from MMKV the
 * way `hubBackup.ts` did before this PR therefore returned an empty
 * payload on export, and writing to MMKV on import never reached the
 * SQLite tables that all hooks read from.
 *
 * Read path:    SQLite warm cache → JSON-string blobs keyed by the
 *               same `FIZRUK_FULL_BACKUP_KEYS` the web copy emits.
 * Apply path:   parse each JSON string → diff-friendly `FizrukDual-
 *               WriteState` slice → `dualWriteFizrukState` against
 *               `EMPTY_STATE`, emitting a fresh-`Date.now()` op-log
 *               batch the LWW guard accepts.
 */

import {
  CUSTOM_EXERCISES_KEY,
  FIZRUK_FULL_BACKUP_KEYS,
  MEASUREMENTS_STORAGE_KEY,
  MONTHLY_PLAN_STORAGE_KEY,
  SELECTED_TEMPLATE_STORAGE_KEY,
  TEMPLATES_STORAGE_KEY,
  WORKOUTS_STORAGE_KEY,
} from "@sergeant/fizruk-domain/constants";
import {
  normalizeMonthlyPlanState,
  type MonthlyPlanState,
} from "@sergeant/fizruk-domain/domain/plan/index";
import {
  parseWorkoutsFromStorage,
  type FizrukData,
  type MeasurementEntry,
  type Workout,
} from "@sergeant/fizruk-domain";
import { STORAGE_KEYS } from "@sergeant/shared";

import { safeReadStringLS, safeWriteLS } from "@/lib/storage";

import { dualWriteFizrukState } from "./sqliteWriter";
import {
  diffFizrukDualWriteOps,
  type FizrukDualWriteState,
} from "./sqliteWriter/diff";
import {
  extractCustomExerciseSnapshots,
  extractDailyLogSnapshots,
  extractMeasurementSnapshots,
  extractMonthlyPlanSnapshot,
  extractProgramsSnapshot,
  extractWorkoutSnapshots,
  extractWorkoutTemplateSnapshots,
  type FizrukDailyLogEntryLike,
  type FizrukProgramsLike,
} from "./fizrukDualWriteState";
import {
  assertFizrukBackupSnapshotReady,
  getCachedFizrukSqliteState,
} from "./sqliteReader";

type RawExerciseDef = FizrukData.RawExerciseDef;
const PROGRAMS_BACKUP_KEY = "fizruk_programs_v1";

const EMPTY_STATE: FizrukDualWriteState = {
  workouts: [],
  customExercises: [],
  measurements: [],
  dailyLog: [],
  monthlyPlan: null,
  workoutTemplates: [],
  programs: null,
  planTemplate: null,
  wellbeing: [],
};

export interface FizrukFullBackupPayload {
  kind: "fizruk-full-backup";
  schemaVersion: 1;
  exportedAt: string;
  data: Record<string, string | null>;
}

let restoreInProgress = false;

/**
 * Snapshot the SQLite warm cache + the still-MMKV-only
 * `FIZRUK_SELECTED_TEMPLATE` slot into the shared LS-string key shape.
 *
 * Cache slices map straight onto LS keys:
 *   workouts                 → `fizruk_workouts_v1`
 *   measurements             → `fizruk_measurements_v1`
 *   dailyLog                 → `fizruk_daily_log_v1`
 *   customExercises          → `fizruk_custom_exercises_v1`
 *   workoutTemplates         → `fizruk_workout_templates_v1`
 *   monthlyPlan              → `fizruk_monthly_plan_v1`
 *   programs                 → `fizruk_programs_v1`
 *
 * `fizruk_selected_template_id_v1` remains a regular MMKV slot
 * (not yet on SQLite); read it directly so its current value lands
 * in the backup just like any other LS-string slot.
 */
export function buildFizrukFullBackupPayload(): FizrukFullBackupPayload {
  if (restoreInProgress) throw new Error("Відновлення Фізрука ще триває.");
  assertFizrukBackupSnapshotReady();
  const cache = getCachedFizrukSqliteState();
  if (cache.refreshedAt === null) {
    throw new Error("Дані Фізрука ще завантажуються. Спробуйте ще раз.");
  }
  const data: Record<string, string | null> = {};

  data[WORKOUTS_STORAGE_KEY] = safeStringify(cache.workouts);
  data[MEASUREMENTS_STORAGE_KEY] = safeStringify(cache.measurements);
  data[STORAGE_KEYS.FIZRUK_DAILY_LOG] = safeStringify(cache.dailyLog);
  data[CUSTOM_EXERCISES_KEY] = safeStringify(cache.customExercises);
  data[TEMPLATES_STORAGE_KEY] = safeStringify(cache.workoutTemplates);
  data[MONTHLY_PLAN_STORAGE_KEY] = cache.monthlyPlan
    ? safeStringify(cache.monthlyPlan)
    : null;
  data[PROGRAMS_BACKUP_KEY] = cache.programs
    ? safeStringify(cache.programs)
    : null;
  data[SELECTED_TEMPLATE_STORAGE_KEY] = safeReadStringLS(
    SELECTED_TEMPLATE_STORAGE_KEY,
    null,
  );

  return {
    kind: "fizruk-full-backup",
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    data,
  };
}

/**
 * Apply mobile array payloads and web envelopes through the dual-write
 * pipeline. Each slot is parsed back into its domain shape, fed through
 * the `extract*Snapshots` helpers and then handed to
 * `dualWriteFizrukState` as a single `prev → next` op batch with a
 * fresh `Date.now()` clientTs.
 */
export async function applyFizrukFullBackupPayload(
  parsed: unknown,
): Promise<void> {
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Невірний формат файлу");
  }
  const d = (parsed as { data?: unknown }).data;
  if (!d || typeof d !== "object") {
    throw new Error("Невірний формат файлу");
  }
  const dataObj = d as Record<string, unknown>;

  const workoutsRaw = dataObj[WORKOUTS_STORAGE_KEY];
  const workouts = parseWorkoutsFromStorage(
    typeof workoutsRaw === "string" ? workoutsRaw : null,
  ) as Workout[];
  const customExercises = parseCustomExercises(dataObj[CUSTOM_EXERCISES_KEY]);
  const measurements = parseJson<MeasurementEntry[]>(
    dataObj[MEASUREMENTS_STORAGE_KEY],
  );
  const dailyLog = parseJson<FizrukDailyLogEntryLike[]>(
    dataObj[STORAGE_KEYS.FIZRUK_DAILY_LOG],
  );
  const workoutTemplates = parseJson<unknown[]>(dataObj[TEMPLATES_STORAGE_KEY]);
  const monthlyPlan = parseMonthlyPlan(dataObj[MONTHLY_PLAN_STORAGE_KEY]);
  const programs = parseJson<FizrukProgramsLike>(dataObj[PROGRAMS_BACKUP_KEY]);
  const activeProgramId = programs?.activeProgramId;
  const selectedTemplateRaw = dataObj[SELECTED_TEMPLATE_STORAGE_KEY];

  const next: FizrukDualWriteState = {
    workouts: extractWorkoutSnapshots(workouts),
    customExercises: Array.isArray(customExercises)
      ? extractCustomExerciseSnapshots(customExercises)
      : [],
    measurements: Array.isArray(measurements)
      ? extractMeasurementSnapshots(
          measurements as ReadonlyArray<{ id: string; at: string }>,
        )
      : [],
    dailyLog: extractDailyLogSnapshots(dailyLog ?? []),
    monthlyPlan: monthlyPlan ? extractMonthlyPlanSnapshot(monthlyPlan) : null,
    workoutTemplates: Array.isArray(workoutTemplates)
      ? extractWorkoutTemplateSnapshots(
          workoutTemplates as ReadonlyArray<{ id: string }>,
        )
      : [],
    programs:
      typeof activeProgramId === "string" || activeProgramId === null
        ? extractProgramsSnapshot({ activeProgramId })
        : null,
    planTemplate: null,
    wellbeing: [],
  };

  if (restoreInProgress) throw new Error("Відновлення Фізрука ще триває.");
  restoreInProgress = true;
  const outcome = await dualWriteFizrukState(EMPTY_STATE, next, {
    refreshAfterApply: true,
  }).finally(() => {
    restoreInProgress = false;
  });
  if (outcome.status === "skipped") {
    // The writer checks its context before computing the diff. An empty
    // backup or a template selection alone does not need SQLite.
    if (
      outcome.reason !== "no-ops" &&
      diffFizrukDualWriteOps(EMPTY_STATE, next).length > 0
    ) {
      throw new Error("Не вдалося зберегти дані Фізрука.");
    }
  } else if (outcome.result.errored > 0 || outcome.result.skipped > 0) {
    throw new Error("Не вдалося зберегти дані Фізрука.");
  }

  // `fizruk_selected_template_id_v1` is not yet a SQLite slot — keep
  // writing it to MMKV directly so the import still restores the
  // user's last-selected template.
  if (
    typeof selectedTemplateRaw === "string" &&
    !safeWriteLS(SELECTED_TEMPLATE_STORAGE_KEY, selectedTemplateRaw)
  ) {
    throw new Error("Не вдалося відновити вибраний шаблон Фізрука.");
  }
}

function safeStringify(v: unknown): string | null {
  try {
    return JSON.stringify(v);
  } catch {
    return null;
  }
}

function parseJson<T>(raw: unknown): T | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function parseCustomExercises(raw: unknown): RawExerciseDef[] | null {
  const parsed = parseJson<unknown>(raw);
  if (parsed === null || parsed === undefined) return null;
  if (Array.isArray(parsed)) return parsed as RawExerciseDef[];
  if (parsed && typeof parsed === "object") {
    const { exercises, items } = parsed as {
      exercises?: unknown;
      items?: unknown;
    };
    if (Array.isArray(exercises)) return exercises as RawExerciseDef[];
    return Array.isArray(items) ? (items as RawExerciseDef[]) : [];
  }
  return [];
}

function parseMonthlyPlan(raw: unknown): MonthlyPlanState | null {
  const parsed = parseJson<unknown>(raw);
  if (parsed === null || parsed === undefined) return null;
  try {
    return normalizeMonthlyPlanState(parsed);
  } catch {
    return null;
  }
}

export { FIZRUK_FULL_BACKUP_KEYS };
