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
  isEquipmentMissing,
  isKitchenEquipmentId,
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
  isEquipmentMissing,
  isKitchenEquipmentId,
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
 */
export function equipmentSignature(
  owned: readonly string[],
  custom: readonly string[],
  preferred?: string | null,
): string {
  const o = [...new Set(owned)].sort().join(",");
  const c = [...new Set(custom.map((x) => x.trim().toLowerCase()))]
    .filter(Boolean)
    .sort()
    .join(",");
  const p = (preferred ?? "").trim().toLowerCase();
  if (!o && !c && !p) return "";
  return `${o}|${c}|${p}`;
}
