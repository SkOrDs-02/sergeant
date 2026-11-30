import {
  isEquipmentMissing,
  isKitchenEquipmentId,
  normalizeCustomEquipment,
  type KitchenEquipmentId,
} from "@sergeant/shared";
import type { ResolvedEquipment } from "./prompt-builders.js";

/** Межі чисел приладу в рецепті: поза межами це `null`, не обрізання. */
export const EQUIPMENT_BOUNDS = {
  temperatureMin: 30,
  temperatureMax: 300,
  minutesMin: 1,
  minutesMax: 600,
  modeMax: 60,
} as const;

/** Прилад страви плану. */
export interface PlanMealEquipment {
  id: KitchenEquipmentId | "other";
  /** Назва приладу для `"other"`, інакше `null`. */
  label: string | null;
  /** Рахує сервер за списком із запиту. */
  missing: boolean;
}

/** Прилад рецепта: плюс режим, температура й час. */
export interface RecipeEquipment extends PlanMealEquipment {
  mode: string | null;
  temperatureC: number | null;
  minutes: number | null;
}

function inRangeOrNull(x: unknown, min: number, max: number): number | null {
  if (x == null || x === "") return null;
  const n = Number(x);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : null;
}

/**
 * Прилад від моделі → `{id, label, missing}`. Відомий id лишається, невідомий
 * стає `"other"` з назвою з того, що повернула модель; порожня назва при
 * `"other"` дає `null`. `missing` рахується за списком користувача.
 */
export function normalizePlanEquipment(
  rawId: unknown,
  rawLabel: unknown,
  eq: ResolvedEquipment,
): PlanMealEquipment | null {
  const idText = typeof rawId === "string" ? rawId.trim() : "";
  let id: KitchenEquipmentId | "other";
  let label: string | null = null;
  if (isKitchenEquipmentId(idText)) {
    id = idText;
  } else {
    id = "other";
    const fallback = idText === "other" ? "" : idText;
    const named =
      typeof rawLabel === "string" && rawLabel.trim() ? rawLabel : fallback;
    label = normalizeCustomEquipment([named])[0] ?? null;
    if (!label) return null;
  }
  return {
    id,
    label,
    missing: isEquipmentMissing(eq.owned, eq.custom, { id, label }),
  };
}

/** Об'єкт `equipment` страви денного плану. */
export function normalizeMealEquipment(
  raw: unknown,
  eq: ResolvedEquipment,
): PlanMealEquipment | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  return normalizePlanEquipment(rec["id"], rec["label"], eq);
}

/** Об'єкт `equipment` рецепта. */
export function normalizeRecipeEquipment(
  raw: unknown,
  eq: ResolvedEquipment,
): RecipeEquipment | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const base = normalizePlanEquipment(rec["id"], rec["label"], eq);
  if (!base) return null;
  const modeRaw = typeof rec["mode"] === "string" ? rec["mode"].trim() : "";
  return {
    ...base,
    mode: modeRaw.slice(0, EQUIPMENT_BOUNDS.modeMax).trim() || null,
    temperatureC: inRangeOrNull(
      rec["temperatureC"],
      EQUIPMENT_BOUNDS.temperatureMin,
      EQUIPMENT_BOUNDS.temperatureMax,
    ),
    minutes: inRangeOrNull(
      rec["minutes"],
      EQUIPMENT_BOUNDS.minutesMin,
      EQUIPMENT_BOUNDS.minutesMax,
    ),
  };
}
