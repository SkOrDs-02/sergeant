/**
 * Mobile Nutrition — backup payload helpers.
 *
 * Stage 13 PR #071 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md` — mirror of
 * `apps/web/src/modules/nutrition/domain/nutritionBackup.ts`. Reads
 * via the SQLite warm cache (`loadNutritionLog` / `loadNutritionPrefs` /
 * `loadActivePantryId` / `loadPantries`); restores via one awaited
 * dual-write batch. After Stage 8 PR
 * #057n-tombstone-mobile the MMKV slots are empty, so the prior
 * direct-MMKV pass-through in `hubBackup.ts` was a no-op on import and
 * a stale read on export. Mirroring web's pattern restores parity.
 */

import {
  normalizeNutritionLog,
  normalizeNutritionPrefs,
  type NutritionLog,
  type NutritionPrefs,
  type Pantry,
  type PantryItem,
  type PantryItemSource,
} from "@sergeant/nutrition-domain";

import {
  loadActivePantryId,
  loadNutritionLog,
  loadNutritionPrefs,
  loadPantries,
} from "./nutritionStore";
import {
  extractMealSnapshots,
  extractPantrySnapshots,
  peekNutritionDualWriteState,
} from "./dualWriteState";
import { getCachedNutritionSqliteState } from "./sqliteReader";
import { dualWriteNutritionState } from "./sqliteWriter";

export const NUTRITION_BACKUP_KIND = "hub-nutrition-backup";
export const NUTRITION_BACKUP_SCHEMA_VERSION = 1;

export interface NutritionBackupData {
  stateSchemaVersion: 1;
  pantries: Pantry[];
  activePantryId: string;
  prefs: NutritionPrefs;
  log: NutritionLog | Record<string, unknown>;
}

export interface NutritionBackupPayload {
  kind: typeof NUTRITION_BACKUP_KIND;
  schemaVersion: number;
  exportedAt: string;
  data: NutritionBackupData;
}

function safeString(x: unknown, fallback = ""): string {
  return x == null ? fallback : String(x);
}

function safeNumber(x: unknown, fallback: number | null = null): number | null {
  const n = Number(x);
  return Number.isFinite(n) ? n : fallback;
}

function normalizePantryItemSources(
  raw: unknown,
): PantryItemSource[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const sources: PantryItemSource[] = [];
  // A partial list would no longer account for the saved item quantity.
  for (const source of raw as unknown[]) {
    if (!source || typeof source !== "object") return undefined;
    const rec = source as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    const unit = typeof rec.unit === "string" ? rec.unit.trim() : "";
    const qty = rec.qty;
    const addedAt = rec.addedAt;
    if (
      !name ||
      !unit ||
      typeof qty !== "number" ||
      !Number.isFinite(qty) ||
      qty <= 0
    ) {
      return undefined;
    }
    if (addedAt != null && typeof addedAt !== "string") return undefined;

    const item: PantryItemSource = {
      name,
      qty,
      unit,
      addedAt: addedAt ?? null,
    };
    for (const key of ["packCount", "packGrams", "originalQty"] as const) {
      const value = rec[key];
      if (value === undefined) continue;
      if (
        value !== null &&
        (typeof value !== "number" || !Number.isFinite(value))
      ) {
        return undefined;
      }
      item[key] = value;
    }
    sources.push(item);
  }
  return sources;
}

function normalizePantryItem(x: unknown): PantryItem | null {
  if (!x || typeof x !== "object") return null;
  const rec = x as Record<string, unknown>;
  const name = safeString(rec.name, "").trim();
  if (!name) return null;
  const qty =
    rec.qty == null || rec.qty === "" ? null : safeNumber(rec.qty, null);
  const unit =
    rec.unit == null || rec.unit === ""
      ? null
      : safeString(rec.unit, "").trim();
  const notes =
    rec.notes == null || rec.notes === ""
      ? null
      : safeString(rec.notes, "").trim();
  const id = typeof rec.id === "string" ? rec.id.trim() : "";
  const sources = normalizePantryItemSources(rec.sources);
  return {
    ...(id ? { id } : {}),
    name,
    qty,
    unit,
    notes,
    ...(sources ? { sources } : {}),
  };
}

function normalizePantry(x: unknown): Pantry | null {
  if (!x || typeof x !== "object") return null;
  const rec = x as Record<string, unknown>;
  const id = safeString(rec.id, "").trim();
  const name = safeString(rec.name, "").trim() || "Склад";
  const text = safeString(rec.text, "");
  const items = Array.isArray(rec.items)
    ? rec.items
        .map(normalizePantryItem)
        .filter((v): v is PantryItem => v != null)
    : [];
  return { id: id || `p_${Date.now()}`, name, text, items };
}

/**
 * Дзеркало web-гілки: доменна нормалізація зберігає невідомі ключі,
 * `favoriteFoodIds` / `favoriteRecipeIds` і невідомі id техніки.
 */
function normalizePrefs(x: unknown): NutritionPrefs {
  return normalizeNutritionPrefs(x);
}

/**
 * Read every Nutrition slot from the SQLite warm cache and return a
 * cross-platform-compatible backup payload. Pre-boot, the loaders fall
 * back to a default pantry / empty log / default prefs so the payload
 * still validates on the receiving side.
 */
export function buildNutritionBackupPayload(): NutritionBackupPayload {
  const pantries = loadPantries();
  const activePantryId = safeString(loadActivePantryId(), "home") || "home";
  const prefs = loadNutritionPrefs();
  const log = loadNutritionLog();

  return {
    kind: NUTRITION_BACKUP_KIND,
    schemaVersion: NUTRITION_BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      stateSchemaVersion: 1,
      pantries: Array.isArray(pantries)
        ? pantries.map(normalizePantry).filter((v): v is Pantry => v != null)
        : [],
      activePantryId,
      prefs: normalizePrefs(prefs),
      log: log && typeof log === "object" && !Array.isArray(log) ? log : {},
    },
  };
}

/**
 * Restore the slices supplied by the file in one dual-write batch.
 * An absent slice keeps the current value, and a present empty slice
 * replaces the previous value with an empty one.
 */
export async function applyNutritionBackupPayload(
  payload: unknown,
): Promise<void> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Некоректний бекап харчування.");
  }
  const p = payload as Record<string, unknown>;
  if (p.kind !== NUTRITION_BACKUP_KIND) {
    throw new Error("Некоректний тип бекапу харчування.");
  }
  if (typeof p.schemaVersion !== "number") {
    throw new Error("Некоректна версія схеми бекапу харчування.");
  }
  const data = p.data as Record<string, unknown> | undefined;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Некоректні дані бекапу харчування.");
  }

  if (getCachedNutritionSqliteState().refreshedAt === null) {
    throw new Error("Дані харчування ще завантажуються. Спробуй ще раз.");
  }
  const prev = peekNutritionDualWriteState();
  if (!prev) {
    throw new Error("Сховище харчування недоступне. Спробуй ще раз.");
  }

  const { pantries, log, prefs, activePantryId } = data;
  const outcome = await dualWriteNutritionState(prev, {
    ...prev,
    pantries: Array.isArray(pantries)
      ? extractPantrySnapshots(
          pantries.map(normalizePantry).filter((p): p is Pantry => p !== null),
        )
      : prev.pantries,
    meals:
      log && typeof log === "object" && !Array.isArray(log)
        ? extractMealSnapshots(normalizeNutritionLog(log))
        : prev.meals,
    prefs:
      prefs !== undefined || activePantryId !== undefined
        ? {
            prefsJson:
              prefs === undefined && prev.prefs
                ? prev.prefs.prefsJson
                : JSON.stringify(normalizePrefs(prefs)),
            activePantryId:
              activePantryId === undefined
                ? (prev.prefs?.activePantryId ?? null)
                : safeString(activePantryId, "home") || "home",
          }
        : prev.prefs,
  });

  if (outcome.status === "skipped") {
    if (outcome.reason === "no-ops") return;
    throw new Error("Сховище харчування недоступне. Спробуй ще раз.");
  }
  if (outcome.result.errored > 0 || outcome.result.skipped > 0) {
    throw new Error("Не вдалося відновити всі дані харчування.");
  }
}
