/**
 * Mobile Routine — backup payload helpers.
 *
 * Stage 13 PR #071 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md` — mirror of
 * `apps/web/src/modules/routine/lib/routineStorage.ts`'s
 * `buildRoutineBackupPayload()` / `applyRoutineBackupPayload()` so the
 * mobile hub backup can delegate (instead of reaching into the now-empty
 * `STORAGE_KEYS.ROUTINE` MMKV slot directly). Read-side hits the SQLite
 * warm cache via `loadRoutineState()`; write-side waits for local SQLite
 * restoration before publishing the new cache.
 */

import {
  ROUTINE_SCHEMA_VERSION,
  ensureHabitOrder,
  isValidDateKey,
  normalizeRoutineState,
  type RoutineState,
} from "@sergeant/routine-domain";

import { loadRoutineState } from "./routineStore";
import {
  assertRoutineBackupSnapshotReady,
  getCachedSqliteRoutineState,
} from "./sqliteReader";
import { restoreRoutineSqliteState } from "./sqliteWriter";

export const ROUTINE_BACKUP_KIND = "hub-routine-backup";
let restoreInProgress = false;

export interface RoutineBackupPayload {
  kind: typeof ROUTINE_BACKUP_KIND;
  schemaVersion: number;
  exportedAt: string;
  data: RoutineState;
}

/**
 * Build a JSON-serializable backup payload. Reads from the SQLite warm
 * cache (populated at boot by `useRoutineSqliteReadBoot`); pre-boot the
 * loader returns `defaultRoutineState()` so the payload still has a
 * sensible shape.
 */
export function buildRoutineBackupPayload(): RoutineBackupPayload {
  if (restoreInProgress) throw new Error("Відновлення Рутини ще триває.");
  assertRoutineBackupSnapshotReady();
  return {
    kind: ROUTINE_BACKUP_KIND,
    schemaVersion: ROUTINE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      ...loadRoutineState(),
      skips: getCachedSqliteRoutineState().skips,
    },
  };
}

function parseRoutineBackupPayload(parsed: unknown): RoutineState {
  const data = (parsed as { data?: unknown } | null | undefined)?.data;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (parsed as { kind?: unknown }).kind !== ROUTINE_BACKUP_KIND ||
    !data ||
    typeof data !== "object" ||
    Array.isArray(data)
  ) {
    throw new Error("Некоректний файл резервної копії Рутини.");
  }
  const payload = data as Record<string, unknown>;
  for (const key of ["habits", "tags", "categories"] as const) {
    const list = payload[key];
    if (list === undefined) continue;
    if (
      !Array.isArray(list) ||
      !list.every(
        (item: unknown) =>
          item !== null &&
          typeof item === "object" &&
          "id" in item &&
          typeof item.id === "string" &&
          item.id !== "",
      )
    ) {
      throw new Error("Пошкоджено список у резервній копії Рутини.");
    }
  }
  const completions = payload["completions"];
  if (
    completions !== undefined &&
    (!completions ||
      typeof completions !== "object" ||
      Array.isArray(completions) ||
      !Object.values(completions).every(
        (dates: unknown) => Array.isArray(dates) && dates.every(isValidDateKey),
      ))
  ) {
    throw new Error("Пошкоджено журнал відміток у резервній копії Рутини.");
  }
  return normalizeRoutineState(payload);
}

/** Відновити Рутину й дочекатися підтвердження локального запису. */
export async function applyRoutineBackupPayload(
  parsed: unknown,
): Promise<void> {
  const merged = parseRoutineBackupPayload(parsed);
  const { state } = ensureHabitOrder(merged);
  if (restoreInProgress) throw new Error("Відновлення Рутини ще триває.");
  restoreInProgress = true;
  try {
    await restoreRoutineSqliteState(state);
  } catch {
    throw new Error(
      "Не вдалося записати дані після імпорту (наприклад, переповнення сховища).",
    );
  } finally {
    restoreInProgress = false;
  }
}
