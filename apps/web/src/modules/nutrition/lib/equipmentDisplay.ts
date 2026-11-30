/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Показ приладу страви (спека nutrition-kitchen-equipment): розбір поля
 * `equipment` з відповіді, підписи чипів і рядок режиму рецепта.
 *
 * AI-CONTEXT: відповідь моделі й план із синку приходять як `unknown`, тож
 * розбір захисний: невідомий `id`, порожня назва для `"other"` чи зламана
 * форма дають `null` (чипа немає), а не виняток посеред рендера. Підпис
 * приладу зі списку бере таблиця домену, поле `label` для нього завжди `null`.
 */
import {
  KITCHEN_EQUIPMENT_LABELS,
  KITCHEN_EQUIPMENT_MISSING_LABELS,
  customEquipmentMissingLabel,
  isKitchenEquipmentId,
} from "@sergeant/nutrition-domain";

export interface EquipmentView {
  /** Підпис чипа приладу. */
  label: string;
  /** Прилада немає в списку користувача (рахує сервер). */
  missing: boolean;
  /** Готовий рядок чипа-попередження. */
  missingLabel: string;
  mode: string | null;
  temperatureC: number | null;
  minutes: number | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;

/**
 * Ті самі межі, що на сервері (`EQUIPMENT_BOUNDS`): план із синку міг прийти
 * не від нашого сервера. Поза межами частина пропускається.
 */
const LABEL_MAX = 40;
const MODE_MAX = 60;
const TEMPERATURE_RANGE = [30, 300] as const;
const MINUTES_RANGE = [1, 600] as const;

const inRange = (v: unknown, [min, max]: readonly [number, number]) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max
    ? v
    : null;

const textMax = (v: unknown, max: number): string | null => {
  const t = text(v);
  return t && t.length <= max ? t : null;
};

export function readEquipment(raw: unknown): EquipmentView | null {
  if (!isRecord(raw)) return null;
  const id = raw["id"];
  let label: string;
  let missingLabel: string;
  if (typeof id === "string" && isKitchenEquipmentId(id)) {
    label = KITCHEN_EQUIPMENT_LABELS[id];
    missingLabel = KITCHEN_EQUIPMENT_MISSING_LABELS[id];
  } else if (id === "other") {
    const name = textMax(raw["label"], LABEL_MAX);
    if (!name) return null;
    label = name;
    missingLabel = customEquipmentMissingLabel(name);
  } else {
    return null;
  }
  return {
    label,
    missing: raw["missing"] === true,
    missingLabel,
    mode: textMax(raw["mode"], MODE_MAX),
    temperatureC: inRange(raw["temperatureC"], TEMPERATURE_RANGE),
    minutes: inRange(raw["minutes"], MINUTES_RANGE),
  };
}

/**
 * Рядок режиму рецепта: «Аерогриль · 180 °C · 15 хв». Відсутні частини
 * пропускаються разом із роздільником; рядок лише з назвою приладу не
 * показуємо, бо її вже каже чип.
 */
export function equipmentLine(view: EquipmentView): string | null {
  const parts = [
    view.label,
    view.mode,
    view.temperatureC != null ? `${view.temperatureC}\u202F°C` : null,
    view.minutes != null ? `${view.minutes}\u202Fхв` : null,
  ].filter((p): p is string => p != null);
  return parts.length > 1 ? parts.join(" · ") : null;
}

/** Прилад страви денного плану (`meal.equipment`). */
export function dayMealEquipment(meal: unknown): EquipmentView | null {
  return isRecord(meal) ? readEquipment(meal["equipment"]) : null;
}

/**
 * Прилад `index`-ї страви дня тижневого плану. `mealEquipment` паралельний до
 * `meals`: якщо довжини розійшлись (стара відповідь, ручна правка), індекси
 * не вирівняні, і чипи не показуємо, а не зсуваємо на сусідні страви.
 */
export function weekMealEquipment(
  day: unknown,
  index: number,
): EquipmentView | null {
  if (!isRecord(day)) return null;
  const meals = day["meals"];
  const eq = day["mealEquipment"];
  if (!Array.isArray(meals) || !Array.isArray(eq)) return null;
  if (meals.length !== eq.length) return null;
  return readEquipment(eq[index]);
}
