/**
 * Чиста логіка кухонної техніки (спека nutrition-kitchen-equipment), спільна
 * для сервера (нормалізація запиту й відповіді моделі) і `nutrition-domain`
 * (prefs, UI). Сервер не залежить від `nutrition-domain`, тож логіка живе
 * тут, а домен її реекспортує.
 */
import {
  KITCHEN_EQUIPMENT_CUSTOM_MAX,
  KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX,
  KITCHEN_EQUIPMENT_IDS,
  type KitchenEquipmentId,
} from "../schemas/api";

/** Підписи приладів у списку вибору. */
export const KITCHEN_EQUIPMENT_LABELS: Readonly<
  Record<KitchenEquipmentId, string>
> = {
  stove: "Плита",
  oven: "Духовка",
  microwave: "Мікрохвильовка",
  multicooker: "Мультиварка",
  airfryer: "Аерогриль",
  blender: "Блендер",
  grill: "Гриль",
  steamer: "Пароварка",
  toaster: "Тостер",
  sandwich_maker: "Сендвічниця або вафельниця",
  bread_maker: "Хлібопічка",
  sous_vide: "Су-від",
  food_processor: "Кухонний комбайн",
};

const KNOWN_IDS: ReadonlySet<string> = new Set(KITCHEN_EQUIPMENT_IDS);

export function isKitchenEquipmentId(v: unknown): v is KitchenEquipmentId {
  return typeof v === "string" && KNOWN_IDS.has(v);
}

/** Довільний ввід → унікальні відомі id, порядок першого входження. */
export function normalizeKitchenEquipment(
  input: unknown,
): KitchenEquipmentId[] {
  if (!Array.isArray(input)) return [];
  const out: KitchenEquipmentId[] = [];
  for (const v of input) {
    if (isKitchenEquipmentId(v) && !out.includes(v)) out.push(v);
  }
  return out;
}

// eslint-disable-next-line no-control-regex -- свідомо чистимо керівні символи
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const PROMPT_UNSAFE_CHARS = /[{}[\]<>"\\]/g;

/**
 * Свій прилад іде в промпт як дані, тож чистимо: керівні символи й переноси
 * рядка, `{}[]<>"` і зворотна коса, стиснуті пробіли, ≤40 символів; порожнє
 * і дублікати (без урахування регістру) відкидаємо, лишаємо перші 5.
 */
export function normalizeCustomEquipment(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of input) {
    if (typeof v !== "string") continue;
    const name = v
      .replace(CONTROL_CHARS, " ")
      .replace(PROMPT_UNSAFE_CHARS, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX)
      .trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= KITCHEN_EQUIPMENT_CUSTOM_MAX) break;
  }
  return out;
}

export interface EquipmentRef {
  /** Id зі списку або `"other"` для власного приладу. */
  id: string;
  label?: string | null;
}

/**
 * Чи прилад страви «чужий». `false`, коли обидва списки порожні (техніку не
 * вказано) або приладу немає (`null`); для id зі списку `true`, якщо його
 * немає в `owned`; для `"other"` `true`, коли `label` не збігається з жодним
 * `custom` без урахування регістру й крайніх пробілів.
 */
export function isEquipmentMissing(
  owned: readonly string[],
  custom: readonly string[],
  equipment: EquipmentRef | null | undefined,
): boolean {
  if (!equipment) return false;
  if (owned.length === 0 && custom.length === 0) return false;
  if (equipment.id !== "other") return !owned.includes(equipment.id);
  const label = (equipment.label ?? "").trim().toLowerCase();
  return !custom.some((c) => c.trim().toLowerCase() === label);
}
