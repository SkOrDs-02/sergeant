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
  type EquipmentRef,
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
export type { EquipmentRef, KitchenEquipmentId };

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
  const c = [...new Set(custom.map((x) => x.trim().toLowerCase()))]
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
