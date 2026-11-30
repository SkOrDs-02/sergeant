import {
  equipmentNameKey,
  isEquipmentMissing,
  matchKitchenEquipment,
  normalizeCustomEquipment,
  type KitchenEquipmentId,
  type PlanMealEquipment,
  type RecipeEquipment,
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

function inRangeOrNull(x: unknown, min: number, max: number): number | null {
  let n: number;
  if (typeof x === "number") n = x;
  else if (typeof x === "string" && x.trim() !== "") n = Number(x);
  else return null; // true, масив, об'єкт, null, "" - не числа
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : null;
}

/** Свій прилад користувача за назвою (без регістру); його написання зі списку. */
function ownCustom(raw: string, eq: ResolvedEquipment): string | null {
  const t = equipmentNameKey(raw);
  if (!t) return null;
  return eq.custom.find((c) => equipmentNameKey(c) === t) ?? null;
}

/** Чистка тексту режиму: керівні символи й переноси в пробіл, ≤ max кодових точок. */
function cleanMode(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const flat = raw.replace(
    // eslint-disable-next-line no-control-regex -- свідомо чистимо керівні символи
    /[\u0000-\u001f\u007f-\u009f\u{2028}\u{2029}]/gu,
    " ",
  );
  const text = flat
    .replace(/\p{Cf}/gu, "")
    .replace(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
      "",
    )
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
  const clipped = Array.from(text).slice(0, max).join("").trim();
  return clipped || null;
}

/**
 * Прилад від моделі → `{id, label, missing}`. Відомий id (або підпис зі списку,
 * будь-який регістр) лишається, невідомий
 * стає `"other"` з назвою з того, що повернула модель; порожня назва при
 * `"other"` дає `null`. `missing` рахується за списком користувача.
 */
export function normalizePlanEquipment(
  rawId: unknown,
  rawLabel: unknown,
  eq: ResolvedEquipment,
): PlanMealEquipment | null {
  const idText = typeof rawId === "string" ? rawId.trim() : "";
  const idIsOther = equipmentNameKey(idText) === "other";
  let id: KitchenEquipmentId | "other";
  let label: string | null = null;
  // Назва свого приладу користувача важливіша за збіг зі списком: модель
  // могла написати id `grill` для його «Гриль-сковорода». Свої назви після
  // канонізації ніколи не збігаються з id чи підписом зі списку.
  for (const v of [rawLabel, idText]) {
    const mine = typeof v === "string" ? ownCustom(v, eq) : null;
    if (mine) return { id: "other", label: mine, missing: false };
  }
  const known =
    matchKitchenEquipment(idText) ?? matchKitchenEquipment(rawLabel);
  if (known) {
    id = known;
  } else {
    id = "other";
    const fallback = idIsOther ? "" : idText;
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
  return {
    ...base,
    mode: cleanMode(rec["mode"], EQUIPMENT_BOUNDS.modeMax),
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
