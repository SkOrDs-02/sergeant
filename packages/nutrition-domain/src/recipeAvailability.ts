/**
 * Status: Active
 *
 * Чи вистачить Комори на збережену страву (спека
 * `docs/work/specs/nutrition-pantry-find-recipe.md`). Інгредієнти рецепта це
 * вільні рядки, тож відповідь має три стани: «усе є», «звір» і «бракує».
 * «Усе є» кажемо лише тоді, коли кількості справді порівняно. Нічого не списує.
 */
import {
  canonicalFoodKey,
  displayFoodName,
  parseLoosePantryText,
} from "./pantryTextParser.js";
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

// Кухонні міри без ваги («2 ст. л.», «1/2 склянки»): порівняти з Коморою їх не
// можна, але потреба названа явно.
const VAGUE_RE =
  /(?:\d+(?:[.,/]\d+)?\s*)?(?:(?:ст|ч)\.?\s*л(?:ож\p{L}*)?\.?|склян\p{L}*|зубч\p{L}*|пуч\p{L}*|жмен\p{L}*|дрібк\p{L}*|щіпк\p{L}*)(?!\p{L})/giu;
const TO_TASTE_RE = /за смаком|до смаку/giu;

/**
 * Те, що зазвичай є на кухні й чого в Комору не записують. Назва має збігтися
 * цілком: «Перець болгарський» чи «Олія кунжутна» сюди не належать.
 */
const STAPLES: ReadonlySet<string> = new Set([
  "сіль",
  "вода",
  "олія",
  "перець",
  "чорний перець",
  "перець чорний",
]);

export interface RecipeIngredient {
  name: string;
  /** Порожня, коли рядок не дає кількості, яку можна порівняти. */
  quantity: string;
  /** Кухонна міра або рядок, який не вдалось розібрати без втрат. */
  unsure: boolean;
}

/** «Сир, 180 г» → назва й кількість. */
export function parseRecipeIngredient(raw: string): RecipeIngredient {
  const measured = raw.replace(VAGUE_RE, " ");
  const text = measured
    .replace(TO_TASTE_RE, " ")
    .replace(/\([^)\d]*\)/gu, " ")
    .replace(/\((\d[^)]*)\)/gu, " $1")
    // «150–250 мл»: беремо більше, щоб «усе є» не виявилось неправдою.
    .replace(/\d+(?:[.,]\d+)?\s*[–—-]\s*(?=\d)/gu, "")
    .replace(/\s*[,:–—-]\s+(?=\d)/gu, " ")
    .replace(/[\s,;:–—-]+$/u, "")
    .replace(/\s+/gu, " ")
    .trim();
  const parsed = parseLoosePantryText(text);
  const only = parsed[0];
  const lossless =
    only !== undefined &&
    parsed.length === 1 &&
    !/\d(?![\d.,]*\s*%)/u.test(only.name);
  if (!lossless) {
    return { name: displayFoodName(text), quantity: "", unsure: true };
  }
  const quantity =
    only.qty != null && only.unit ? `${only.qty} ${only.unit}` : "";
  return {
    name: displayFoodName(only.name),
    quantity,
    unsure: !quantity && measured !== raw,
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
  // Які рядки Комори підходять інгредієнту. Кожен звіряємо окремо: «Сир
  // твердий» поруч не заважає впізнати «Сир кисломолочний 5%».
  const rowsOf = items.map((i) =>
    pantry.flatMap((p, row) =>
      matchPantryItemName(i.name, [p]) != null ? [row] : [],
    ),
  );
  // «Молоко» й «Молока» беруть з того самого запасу, тож мають одну назву.
  const keyOf = rowsOf.map((rows) => rows.join(","));
  const stock = [...new Set(keyOf)].flatMap((key) =>
    key === ""
      ? []
      : key.split(",").map((row) => ({
          ...pantry[Number(row)]!,
          name: items[keyOf.indexOf(key)]!.name,
        })),
  );
  // Запаси перетинаються лише частково: чию частку списувати, невідомо.
  const ambiguous = (idx: number) =>
    rowsOf.some(
      (rows, other) =>
        keyOf[other] !== keyOf[idx] &&
        rows.some((row) => rowsOf[idx]!.includes(row)),
    );
  const list: ShoppingItem[] = items.map((i, idx) => ({
    id: String(idx),
    name: keyOf[idx] ? items[keyOf.indexOf(keyOf[idx]!)]!.name : i.name,
    quantity: i.quantity,
    note: "",
    checked: false,
  }));
  const { categories, athome } = applyPantryToShoppingList(
    { categories: [{ name: "", items: list }] },
    stock,
  );
  const atHome = new Map(athome.map((i) => [i.id, i]));
  const active = new Map(
    categories.flatMap((c) => c.items).map((i) => [i.id, i]),
  );

  const missing: RecipeAvailability["missing"] = [];
  const check: string[] = [];
  items.forEach(({ name, quantity, unsure }, idx) => {
    const staple = STAPLES.has(canonicalFoodKey(name));
    if (staple && !quantity && !unsure) return;
    const home = atHome.get(String(idx));
    const rest = active.get(String(idx));
    const known = rowsOf[idx]!.length > 0;
    if (known ? !quantity || ambiguous(idx) : unsure && staple) {
      check.push(name);
    } else if (home) {
      if (home.calcNote === UNQUANTIFIED_CALC_NOTE) check.push(name);
    } else if (known && rest?.quantity === quantity && rest.calcNote !== "") {
      // Запас є, кількість не змінилась і є примітка: одиниці різні.
      check.push(name);
    } else if (unsure && /[\d,]/u.test(name)) {
      check.push(name);
    } else {
      missing.push({ name, quantity: rest?.quantity ?? quantity });
    }
  });
  const status =
    missing.length > 0
      ? "missing"
      : check.length > 0 || items.length === 0
        ? "check"
        : "ready";
  return { status, missing, check: [...new Set(check)] };
}
