/**
 * Mobile hub backup — build / apply a cross-platform JSON payload.
 *
 * Stage 13 PR #071 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md` rewrote this
 * module to mirror the web pattern (`apps/web/src/core/hub/hubBackup.ts`):
 * each module's reads come from its SQLite warm cache via the
 * canonical `loadXxxState` / `buildXxxBackupPayload` helpers, and each
 * module's writes go through the dual-write trigger via
 * `applyXxxBackupPayload`. The on-disk file format is unchanged so
 * a backup file from web and one from mobile are byte-compatible.
 *
 * Why this matters: after Stage 8 PR #057{r,f,n,k}-tombstone-mobile
 * and Stage 12 / 12.5 fizruk tombstones, the MMKV slots this module
 * used to read are empty. Any direct `safeReadLS(STORAGE_KEYS.…)`
 * call returned stale data on export and any `safeWriteLS(…)`
 * never reached the SQLite tables hooks consume — round-trip
 * export → import → reboot lost every Routine / Fizruk / Nutrition /
 * Finyk row. The delegating pattern keeps SQLite the source of truth
 * end-to-end.
 */

import { STORAGE_KEYS } from "@sergeant/shared";
import {
  normalizeFinykBackup,
  normalizeFinykBackupWithReport,
  type FinykBackup,
  type FinykBackupReport,
} from "@sergeant/finyk-domain/backup";

import { safeReadStringLS, safeWriteLS } from "@/lib/storage";

import {
  persistFinykNormalizedToStorage,
  readFinykBackupFromCache,
} from "@/modules/finyk/lib/finykBackup";
import {
  applyFizrukFullBackupPayload,
  buildFizrukFullBackupPayload,
} from "@/modules/fizruk/lib/fizrukBackup";
import {
  applyNutritionBackupPayload,
  buildNutritionBackupPayload,
} from "@/modules/nutrition/lib/nutritionBackup";
import {
  applyRoutineBackupPayload,
  buildRoutineBackupPayload,
} from "@/modules/routine/lib/routineBackup";

export const HUB_BACKUP_KIND = "hub-backup";
export const HUB_BACKUP_SCHEMA_VERSION = 1;

interface HubBackupPayload {
  kind: typeof HUB_BACKUP_KIND;
  schemaVersion: number;
  exportedAt: string;
  finyk: unknown;
  fizruk: unknown;
  routine: unknown;
  nutrition: unknown;
  hub?: { lastModule?: string };
}

let restoreInProgress = false;

function requireIdleBackup(): void {
  if (restoreInProgress) {
    throw new Error("Відновлення резервної копії ще триває.");
  }
}

export function buildHubBackupPayload(): HubBackupPayload {
  requireIdleBackup();
  let finyk: unknown;
  try {
    finyk = normalizeFinykBackup(readFinykBackupFromCache());
  } catch {
    finyk = readFinykBackupFromCache();
  }

  const hub: Record<string, string> = {};
  const lastModule = safeReadStringLS(STORAGE_KEYS.LAST_MODULE, null);
  if (lastModule) hub.lastModule = lastModule;

  return {
    kind: HUB_BACKUP_KIND,
    schemaVersion: HUB_BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    finyk,
    fizruk: buildFizrukFullBackupPayload(),
    routine: buildRoutineBackupPayload(),
    nutrition: buildNutritionBackupPayload(),
    hub: Object.keys(hub).length ? hub : undefined,
  };
}

export function isHubBackupPayload(
  parsed: unknown,
): parsed is HubBackupPayload {
  return (
    parsed != null &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    (parsed as Record<string, unknown>).kind === HUB_BACKUP_KIND &&
    typeof (parsed as Record<string, unknown>).schemaVersion === "number"
  );
}

export interface ApplyHubBackupResult {
  /** Звіт нормалізації секції Фініка, якщо вона читається. */
  finyk?: FinykBackupReport | undefined;
  /** Секція Фініка не підтвердила збереження. */
  finykFailed?: true | undefined;
  /** Секція Фізрука почала відновлюватися, але не підтвердила збереження. */
  fizrukFailed?: true | undefined;
  /** Секція Їжі не підтвердила збереження. */
  nutritionFailed?: true | undefined;
  /** Секція Рутини пошкоджена або не підтвердила збереження. */
  routineFailed?: true | undefined;
}

export async function applyHubBackupPayload(
  parsed: unknown,
): Promise<ApplyHubBackupResult> {
  requireIdleBackup();
  if (!isHubBackupPayload(parsed)) {
    throw new Error("Некоректний файл резервної копії Hub.");
  }
  restoreInProgress = true;
  try {
    return await applyHubBackupSections(parsed);
  } finally {
    restoreInProgress = false;
  }
}

async function applyHubBackupSections(
  parsed: HubBackupPayload,
): Promise<ApplyHubBackupResult> {
  const result: ApplyHubBackupResult = {};
  // Finyk — normalize then dual-write through the canonical slice helpers.
  if (parsed.finyk && typeof parsed.finyk === "object") {
    try {
      const { backup, report } = normalizeFinykBackupWithReport(parsed.finyk);
      result.finyk = report;
      await persistFinykNormalizedToStorage(backup as FinykBackup);
    } catch {
      result.finykFailed = true;
    }
  }

  if (parsed.routine != null) {
    try {
      await applyRoutineBackupPayload(parsed.routine);
    } catch {
      result.routineFailed = true;
    }
  }

  // Fizruk — module-level apply parses each slot and awaits a single
  // dual-write batch covering workouts / measurements / custom-exercises
  // / templates / monthly-plan; the still-MMKV-only selected-template
  // slot is also restored.
  if (
    parsed.fizruk &&
    typeof parsed.fizruk === "object" &&
    (parsed.fizruk as Record<string, unknown>).kind === "fizruk-full-backup"
  ) {
    try {
      await applyFizrukFullBackupPayload(parsed.fizruk);
    } catch {
      result.fizrukFailed = true;
    }
  }

  if (
    parsed.nutrition &&
    typeof parsed.nutrition === "object" &&
    (parsed.nutrition as Record<string, unknown>).kind ===
      "hub-nutrition-backup"
  ) {
    try {
      await applyNutritionBackupPayload(parsed.nutrition);
    } catch {
      result.nutritionFailed = true;
    }
  }

  // Hub meta — `lastModule` is still a regular MMKV slot.
  if (parsed.hub && typeof parsed.hub === "object") {
    const h = parsed.hub;
    if (h.lastModule) {
      safeWriteLS(STORAGE_KEYS.LAST_MODULE, h.lastModule);
    }
  }
  return result;
}
