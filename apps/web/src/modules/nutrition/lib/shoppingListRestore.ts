/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Відкат прибраних зі списку покупок позицій («Повернути» після «Покласти в
 * комору», «Очистити», «Видалити позначені»). Повертає ЛИШЕ прибрані позиції
 * за id в їхні категорії, а не підміняє список знімком: інакше «Хліб»,
 * доданий за ті 5 секунд, або позиція з pull зникали б разом з відкатом.
 */
import type { ShoppingItem, ShoppingList } from "./shoppingListStorage";

export interface RemovedShoppingEntry {
  categoryName: string;
  item: ShoppingItem;
}

/** Позиції списку, що пройшли `predicate`, разом з назвою категорії. */
export function pickShoppingEntries(
  list: ShoppingList,
  predicate: (item: ShoppingItem) => boolean = () => true,
): RemovedShoppingEntry[] {
  const out: RemovedShoppingEntry[] = [];
  for (const cat of list.categories) {
    for (const item of cat.items) {
      if (predicate(item)) out.push({ categoryName: cat.name, item });
    }
  }
  return out;
}

/** Повертає позиції, id яких у списку зараз немає; решту списку не чіпає. */
export function restoreShoppingEntries(
  list: ShoppingList,
  entries: readonly RemovedShoppingEntry[],
): ShoppingList {
  const present = new Set(
    list.categories.flatMap((c) => c.items.map((i) => i.id)),
  );
  const missing = entries.filter((e) => !present.has(e.item.id));
  if (missing.length === 0) return list;
  const categories = list.categories.map((c) => ({
    ...c,
    items: [...c.items],
  }));
  for (const { categoryName, item } of missing) {
    const cat = categories.find((c) => c.name === categoryName);
    if (cat) cat.items.push(item);
    else categories.push({ name: categoryName, items: [item] });
  }
  return { ...list, categories };
}
