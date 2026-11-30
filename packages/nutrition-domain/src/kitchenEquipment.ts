/**
 * Кухонна техніка користувача (спека nutrition-kitchen-equipment).
 *
 * Список ідентифікаторів і чиста логіка (підписи, нормалізація, `missing`)
 * живуть в `@sergeant/shared`: домен залежить від `shared`, а сервер від
 * домену не залежить. Тут реекспорт і те, що потрібне лише клієнтам.
 */
import {
  KITCHEN_EQUIPMENT_CUSTOM_MAX,
  KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX,
  KITCHEN_EQUIPMENT_IDS,
  KITCHEN_EQUIPMENT_LABELS,
  canonicalizeEquipment,
  canonicalizePreferred,
  equipmentNameKey,
  isEquipmentMissing,
  isKitchenEquipmentId,
  matchKitchenEquipment,
  normalizeCustomEquipment,
  normalizeKitchenEquipment,
  type KitchenEquipmentId,
} from "@sergeant/shared";

export {
  KITCHEN_EQUIPMENT_CUSTOM_MAX,
  KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX,
  KITCHEN_EQUIPMENT_IDS,
  KITCHEN_EQUIPMENT_LABELS,
  canonicalizeEquipment,
  canonicalizePreferred,
  equipmentNameKey,
  isEquipmentMissing,
  isKitchenEquipmentId,
  matchKitchenEquipment,
  normalizeCustomEquipment,
  normalizeKitchenEquipment,
};
export type { KitchenEquipmentId };

/**
 * Готові рядки чипа-попередження. Рід узгоджується вручну («Потрібна
 * духовка», «Потрібен блендер»), тож це таблиця, а не склейка.
 */
export const KITCHEN_EQUIPMENT_MISSING_LABELS: Readonly<
  Record<KitchenEquipmentId, string>
> = {
  stove: "Потрібна плита",
  oven: "Потрібна духовка",
  microwave: "Потрібна мікрохвильовка",
  multicooker: "Потрібна мультиварка",
  airfryer: "Потрібен аерогриль",
  blender: "Потрібен блендер",
  grill: "Потрібен гриль",
  steamer: "Потрібна пароварка",
  toaster: "Потрібен тостер",
  sandwich_maker: "Потрібна сендвічниця або вафельниця",
  bread_maker: "Потрібна хлібопічка",
  sous_vide: "Потрібен су-від",
  food_processor: "Потрібен кухонний комбайн",
};

/** Чип-попередження для власного приладу. */
export function customEquipmentMissingLabel(name: string): string {
  return `Потрібно: ${name}`;
}

/**
 * Стабільний підпис техніки для ключа кешу рецептів: не залежить від порядку
 * й регістру; порожній список без разового вибору дає порожній рядок.
 * Структури йдуть через `JSON.stringify`, тож кома в назві чи свій прилад,
 * що збігається з id, не дають колізій.
 */
export function equipmentSignature(
  owned: readonly string[],
  custom: readonly string[],
  preferred?: string | null,
): string {
  const o = [...new Set(owned)].sort();
  // Ключ порівняння той самий, що в `canonicalizeEquipment` і на сервері:
  // «Тандир», «Тандир.» і «тандир!» дають один підпис.
  const c = [...new Set(custom.map((x) => equipmentNameKey(x)))]
    .filter(Boolean)
    .sort();
  const p = (preferred ?? "").trim().toLowerCase();
  if (o.length === 0 && c.length === 0 && !p) return "";
  return JSON.stringify([o, c, p]);
}

export interface EquipmentLists {
  owned: readonly KitchenEquipmentId[];
  custom: readonly string[];
}

/**
 * «Плита є за замовчуванням» (рішення власника 2026-11-30): коли список
 * техніки переходить із порожнього в непорожній, разом із першим приладом
 * вмикається `stove`. Спрацьовує лише на цьому переході: далі людина може
 * зняти плиту, і вона лишається знятою. Це правило дії в UI, а не
 * нормалізації prefs: наявні prefs і синк з іншого пристрою не переписуємо.
 * `stove` ставиться першим (порядок списку); `added` каже, чи плиту додано
 * автоматично (для рядка-пояснення).
 */
export function applyDefaultStove(
  prev: EquipmentLists,
  next: EquipmentLists,
): { owned: KitchenEquipmentId[]; custom: string[]; added: boolean } {
  const owned = [...next.owned];
  const custom = [...next.custom];
  const wasEmpty = prev.owned.length === 0 && prev.custom.length === 0;
  const nowFilled = owned.length > 0 || custom.length > 0;
  if (wasEmpty && nowFilled && !owned.includes("stove")) {
    return { owned: ["stove", ...owned], custom, added: true };
  }
  return { owned, custom, added: false };
}

/** Скільки id найбільше зберігаємо в `kitchenEquipment` (з урахуванням невідомих). */
export const KITCHEN_EQUIPMENT_STORED_MAX = 50;
const STORED_ID_MAX_LENGTH = 40;
// Без пробілів, керівних і невидимих (Cf) символів.
// eslint-disable-next-line no-control-regex -- свідомо відсікаємо керівні символи
const STORED_ID_UNSAFE = /[\s\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/u;

function isStorableEquipmentId(v: unknown): v is string {
  return (
    typeof v === "string" &&
    v.length > 0 &&
    v.length <= STORED_ID_MAX_LENGTH &&
    !STORED_ID_UNSAFE.test(v)
  );
}

/**
 * Збережений список `kitchenEquipment`: відомі id плюс НЕВІДОМІ рядкові id
 * (ті, що додав новіший клієнт). Невідомі зберігаємо, щоб старий клієнт при
 * будь-якому записі не стирав новий прилад. Порядок входу, без дублікатів,
 * ≤ 50 елементів. Читачі (UI, запит, підпис кешу) працюють лише з відомими:
 * {@link normalizeKitchenEquipment}.
 */
export function normalizeStoredEquipmentIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const v of input) {
    if (isStorableEquipmentId(v) && !out.includes(v)) out.push(v);
    if (out.length >= KITCHEN_EQUIPMENT_STORED_MAX) break;
  }
  return out;
}

/**
 * Нова множина ВІДОМИХ id у збереженому списку без втрати невідомих: зняті
 * відомі вилучаються, нові додаються в кінець, решта лишається на місці.
 */
export function replaceKnownEquipmentIds(
  stored: unknown,
  knownNext: readonly KitchenEquipmentId[],
): string[] {
  const kept = normalizeStoredEquipmentIds(stored).filter(
    (x) => !isKitchenEquipmentId(x) || knownNext.includes(x),
  );
  const added = knownNext.filter((x) => !kept.includes(x));
  return [...kept, ...added].slice(0, KITCHEN_EQUIPMENT_STORED_MAX);
}
