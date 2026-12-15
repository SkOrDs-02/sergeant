/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Розрахований список покупок («що купити» після віднімання комори) як чиста
 * функція. Її ділять картка списку (`useShoppingListPantryMath`) і інструменти
 * чату `build_shopping_list` / `add_to_silpo_cart`, тож чат називає й кладе в
 * кошик рівно те, що картка показує в «Купити», а не сирий список, де лежить
 * і те, що вже вдома.
 */
import {
  applyPantryToShoppingList,
  categorizeFood,
  mergeLowStockIntoList,
  type CalculatedShoppingList,
  type PantryItem,
  type ShoppingList,
} from "@sergeant/nutrition-domain";

const EMPTY_LIST: ShoppingList = { categories: [] };

function toRawCalculated(list: ShoppingList): CalculatedShoppingList {
  return {
    categories: list.categories.map((cat) => ({
      name: cat.name,
      items: cat.items.map((item) => ({
        ...item,
        calcNote: "",
        calcSource: "list" as const,
      })),
    })),
    athome: [],
  };
}

/**
 * Тумблер «Враховувати комору» вимкнений або комора порожня: список як є.
 * Інакше віднімаємо комору й доливаємо низькі залишки, як у картці.
 */
export function calculateShoppingList(
  shoppingList: ShoppingList | null | undefined,
  pantryItems: readonly PantryItem[] | null | undefined,
  pantryMathEnabled: boolean,
): CalculatedShoppingList {
  const list = shoppingList ?? EMPTY_LIST;
  const items = pantryItems ?? [];
  if (!pantryMathEnabled || items.length === 0) return toRawCalculated(list);
  const applied = applyPantryToShoppingList(list, items);
  return mergeLowStockIntoList(applied, items, categorizeFood);
}

/** Невідмічені позиції розрахованого списку, тобто те, що ще треба купити. */
export function toBuyItems(
  calculated: CalculatedShoppingList,
): Array<{ name: string; quantity: string; category: string }> {
  const out: Array<{ name: string; quantity: string; category: string }> = [];
  for (const cat of calculated.categories) {
    for (const item of cat.items) {
      if (item.checked) continue;
      const name = (item.name ?? "").trim();
      if (!name) continue;
      out.push({
        name,
        quantity: (item.quantity ?? "").trim(),
        category: cat.name,
      });
    }
  }
  return out;
}
