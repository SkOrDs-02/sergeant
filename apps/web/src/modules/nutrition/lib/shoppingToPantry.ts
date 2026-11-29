/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Позиція списку покупок -> позиція комори. Назва й кількість у списку
 * лежать окремими полями («Кефір» + «1 л»), тож у комору їдуть структурно,
 * а не склеєною назвою (раніше `quantity` губилась взагалі).
 */
import {
  canonicalFoodKey,
  displayFoodName,
  parseLoosePantryText,
  type PantryItem,
} from "@sergeant/nutrition-domain";
import type { ShoppingItem } from "./shoppingListStorage";

/** Назва + кількість зі списку; `ambiguousQty` лишається, якщо одиниця неясна («Кефір 500»). */
export function shoppingItemToPantryItem(
  item: Pick<ShoppingItem, "name" | "quantity">,
): PantryItem {
  const name = displayFoodName(item.name);
  const quantity = (item.quantity ?? "").trim();
  const bare: PantryItem = { name, qty: null, unit: null, notes: null };
  if (!name) return bare;
  if (!quantity) {
    // Ручна позиція («Сир 300 г», «Нутелла 350»): кількість лежить у назві,
    // тож розбираємо її тим самим парсером, що й «По одному» в коморі.
    const parsed = parseLoosePantryText(name);
    const only = parsed[0];
    if (parsed.length === 1 && only?.name) return only;
    return bare;
  }

  const whole = parseLoosePantryText(`${name} ${quantity}`);
  const first = whole[0];
  if (
    whole.length === 1 &&
    first &&
    canonicalFoodKey(first.name) === canonicalFoodKey(name)
  ) {
    return { ...first, name };
  }
  // Назва з комою чи цифрами ламає розбір цілого рядка: кількість
  // розбираємо окремо, під нейтральною назвою.
  const onlyQty = parseLoosePantryText(`х ${quantity}`);
  const q = onlyQty[0];
  if (onlyQty.length === 1 && q && q.qty != null) {
    const { name: _n, ...rest } = q;
    void _n;
    return { ...rest, name };
  }
  return bare;
}
