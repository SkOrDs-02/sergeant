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
 * своєму місці). `null`, коли рядка вже немає: прибране іншою дією відкат не
 * воскрешає.
 */
export function restorePantryRow(
  pantries: readonly Pantry[],
  before: PlacedPantryItem,
): { pantries: Pantry[]; foundIn: string } | null {
  const { pantryId, localIdx: _localIdx, ...row } = before;
  void _localIdx;
  const indexIn = (p: Pantry) =>
    (Array.isArray(p.items) ? p.items : []).findIndex((x) =>
      before.id
        ? x?.id === before.id
        : p.id === pantryId &&
          matchFoodName(x?.name) === matchFoodName(before.name),
    );
  const holder = pantries.find((p) => indexIn(p) >= 0);
  if (!holder) return null;
  const at = indexIn(holder);
  // Старого місця могло вже не стати: тоді рядок лишається там, де він є.
  const home = pantries.some((p) => p.id === pantryId) ? pantryId : holder.id;
  const next =
    holder.id === home
      ? updatePantry([...pantries], home, (p) => ({
          ...p,
          items: (p.items ?? []).map((x, i) => (i === at ? row : x)),
        }))
      : updatePantry(
          updatePantry([...pantries], holder.id, (p) => ({
            ...p,
            items: (p.items ?? []).filter((_, i) => i !== at),
          })),
          home,
          (p) => ({ ...p, items: [...(p.items ?? []), row] }),
        );
  return { pantries: next, foundIn: holder.id };
}
