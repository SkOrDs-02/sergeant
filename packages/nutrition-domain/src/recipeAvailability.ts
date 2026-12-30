/**
 * Status: Active
 *
 * Чи вистачить Комори на збережену страву (спека
 * `docs/work/specs/nutrition-pantry-find-recipe.md`). Інгредієнти рецепта це
 * вільні рядки, тож відповідь має три стани: «усе є», «звір» і «бракує».
 * «Усе є» кажемо лише тоді, коли кількості справді порівняно. Нічого не списує.
 */
import { displayFoodName, parseLoosePantryText } from "./pantryTextParser.js";
import type { ShoppingItem } from "./shoppingList.js";
import {
  applyPantryToShoppingList,
  matchPantryItemName,
  UNQUANTIFIED_CALC_NOTE,
  type PantryQtyLike,
} from "./shoppingListPantryMath.js";

export interface RecipeAvailability {
  status: "ready" | "check" | "missing";
  /** Чого бракує; `quantity` порожній, коли рецепт її не називає. */
  missing: { name: string; quantity: string }[];
  /** Є або мало б бути вдома, але порівняти кількість не можна. */
  check: string[];
}

// Кухонні міри без ваги («2 ст. л.», «1/2 склянки») і «за смаком»: кількості,
// яку можна порівняти з Коморою, у них немає.
const VAGUE_RE =
  /(?:\d+(?:[.,/]\d+)?\s*)?(?:(?:ст|ч)\.?\s*л(?:ож\p{L}*)?\.?|склян\p{L}*|зубч\p{L}*|пуч\p{L}*|жмен\p{L}*|дрібк\p{L}*|щіпк\p{L}*)(?!\p{L})|за смаком|до смаку/giu;

/** Те, що зазвичай є на кухні й чого в Комору не записують. */
const STAPLE_RE = /^(сіль|солі|вода|води|пер(ець|цю)|олія|олії)(?!\p{L})/iu;

interface Ingredient {
  name: string;
  quantity: string;
}

/** «Сир, 180 г» → назва й кількість; без порівнянної кількості вона порожня. */
export function parseRecipeIngredient(raw: string): Ingredient {
  const text = raw
    .replace(VAGUE_RE, " ")
    .replace(/\((\d[^)]*)\)/gu, " $1")
    .replace(/\s*[,:–—-]\s+(?=\d)/gu, " ")
    .replace(/[\s,;:–—-]+$/u, "")
    .replace(/\s+/gu, " ")
    .trim();
  const parsed = parseLoosePantryText(text)[0];
  if (!parsed) return { name: displayFoodName(text), quantity: "" };
  return {
    name: displayFoodName(parsed.name),
    quantity:
      parsed.qty != null && parsed.unit ? `${parsed.qty} ${parsed.unit}` : "",
  };
}

/** Чи є цей продукт Комори серед інгредієнтів рецепта. */
export function recipeUsesProduct(
  ingredients: readonly string[],
  product: string,
): boolean {
  const item = [{ name: product, qty: 1, unit: "шт" }];
  return ingredients.some(
    (raw) => matchPantryItemName(parseRecipeIngredient(raw).name, item) != null,
  );
}

export function recipeAvailability(
  ingredients: readonly string[],
  pantry: readonly PantryQtyLike[],
): RecipeAvailability {
  const items = ingredients.map(parseRecipeIngredient).filter((i) => i.name);
  const names = new Set(items.map((i) => i.name));
  // Кожен рядок Комори, що підходить інгредієнту, рахуємо під його назвою:
  // «Сир твердий» поруч не заважає впізнати «Сир кисломолочний 5%».
  const stock = [...names].flatMap((name) =>
    pantry
      .filter((p) => matchPantryItemName(name, [p]) != null)
      .map((p) => ({ ...p, name })),
  );
  const stocked = new Set(stock.map((p) => p.name));
  const list: ShoppingItem[] = items.map((i, idx) => ({
    id: String(idx),
    name: i.name,
    quantity: i.quantity,
    note: "",
    checked: false,
  }));
  const { categories, athome } = applyPantryToShoppingList(
    { categories: [{ name: "", items: list }] },
    stock,
  );

  const missing: RecipeAvailability["missing"] = [];
  const check: string[] = [];
  for (const item of categories.flatMap((c) => c.items)) {
    const need = items[Number(item.id)]!.quantity;
    if (!need && STAPLE_RE.test(item.name)) continue;
    // Запас є, але кількість не змінилась і є примітка: одиниці різні.
    const incomparable =
      stocked.has(item.name) && item.quantity === need && item.calcNote !== "";
    if (incomparable) check.push(item.name);
    else missing.push({ name: item.name, quantity: item.quantity });
  }
  for (const item of athome) {
    const need = items[Number(item.id)]!.quantity;
    if (!need && STAPLE_RE.test(item.name)) continue;
    if (!need || item.calcNote === UNQUANTIFIED_CALC_NOTE)
      check.push(item.name);
  }
  const status =
    missing.length > 0 ? "missing" : check.length > 0 ? "check" : "ready";
  return { status, missing, check: [...new Set(check)] };
}
