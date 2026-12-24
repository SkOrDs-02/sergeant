import {
  updatePantry,
  type Pantry,
  type PlacedPantryItem,
} from "@sergeant/nutrition-domain";
import { matchFoodName } from "./pantryTextParser";

/**
 * Повертає рядок комори до знімка `before`: кількість, одиницю, назву, розклад
 * за покупками й місце. Рядок шукаємо за id у всіх місцях, бо разом із
 * кількістю людина могла його й переселити (легасі-рядок без id - за назвою у
 * своєму місці).
 *
 * `revive` - відкат видалення: зниклий рядок вставляється назад туди, де
 * лежав. Без нього `null`: прибране іншою дією відкат правки не воскрешає.
 */
export function restorePantryRow(
  pantries: readonly Pantry[],
  before: PlacedPantryItem,
  revive = false,
): { pantries: Pantry[]; home: string; movedFrom: string | null } | null {
  const { pantryId, localIdx, ...row } = before;
  const isRow = (p: Pantry, x: { id?: string; name: string }) =>
    before.id
      ? x?.id === before.id
      : // Однойменний рядок після видалення - це вже інша позиція.
        !revive &&
        p.id === pantryId &&
        matchFoodName(x?.name) === matchFoodName(before.name);
  const at = (p: Pantry) => (p.items ?? []).findIndex((x) => isRow(p, x));
  const holder = pantries.find((p) => at(p) >= 0);
  if (!holder && !revive) return null;
  // Старого місця могло вже не стати: тоді лишаємо там, де рядок є зараз.
  const home = pantries.some((p) => p.id === pantryId)
    ? pantryId
    : (holder?.id ?? pantries[0]?.id);
  if (!home) return null;
  const inPlace = holder?.id === home;
  const cleared =
    holder && !inPlace
      ? updatePantry([...pantries], holder.id, (p) => ({
          ...p,
          items: (p.items ?? []).filter((x) => !isRow(p, x)),
        }))
      : [...pantries];
  return {
    pantries: updatePantry(cleared, home, (p) => {
      const items = [...(p.items ?? [])];
      items.splice(inPlace ? at(p) : localIdx, inPlace ? 1 : 0, row);
      return { ...p, items };
    }),
    home,
    movedFrom: holder && !inPlace ? holder.id : null,
  };
}
