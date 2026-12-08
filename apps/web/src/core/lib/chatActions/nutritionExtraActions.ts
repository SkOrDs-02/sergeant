import { formatNumberUk } from "@sergeant/shared";
import {
  addLogEntry,
  buildPlacedItems,
  canonicalFoodKey,
  isMealTypeId,
  isValidDayKey,
  mergeItemsIntoPlacesDetailed,
  newPantryItemId,
  normalizeUnit,
  removeLogEntry,
  resolvePlaceForItem,
  updateLogEntry,
  type PantryItem,
} from "@sergeant/nutrition-domain";
import {
  appendNutritionPantryEvent,
  loadNutritionLog,
  loadPantries,
  persistNutritionLog,
  persistPantries,
} from "../../../modules/nutrition/lib/nutritionStorage";
import { NUTRITION_STILL_LOADING } from "../../../modules/nutrition/lib/nutritionStillLoading";
import {
  loadShoppingList,
  persistShoppingList,
  type ShoppingItem,
} from "../../../modules/nutrition/lib/shoppingListStorage";
import type {
  AddToPantryAction,
  ChatAction,
  ChatActionResult,
  CheckShoppingItemAction,
  DeleteMealAction,
  RemoveShoppingItemAction,
  UpdateMealAction,
} from "./types";

/**
 * Другорядні мутації Їжі: правка й видалення прийому, доливання в комору,
 * відмітка й прибирання позицій списку покупок. Винесено з
 * `nutritionActions.ts` (Hard Rule #18); викликається з його `default`-гілки.
 */

/** Знаходить прийом за id; `null`, якщо дня чи прийому немає. */
function findMeal(date: string, mealId: string) {
  const meal = loadNutritionLog()[date]?.meals?.find((m) => m.id === mealId);
  return meal ?? null;
}

function checkMealRef(
  date: unknown,
  mealId: unknown,
): { date: string; mealId: string } | string {
  const d = String(date ?? "").trim();
  const id = String(mealId ?? "").trim();
  if (!isValidDayKey(d)) return "Дата має бути у форматі YYYY-MM-DD.";
  if (!id) return "Потрібен meal_id (з query_nutrition або з блоку ДАНІ).";
  return { date: d, mealId: id };
}

export function deleteMeal(input: DeleteMealAction["input"]): ChatActionResult {
  const ref = checkMealRef(input?.date, input?.meal_id);
  if (typeof ref === "string") return ref;
  const meal = findMeal(ref.date, ref.mealId);
  if (!meal) {
    return `Прийом (id:${ref.mealId}) за ${ref.date} не знайдено. Перевір id через query_nutrition.`;
  }
  if (
    !persistNutritionLog(
      removeLogEntry(loadNutritionLog(), ref.date, ref.mealId),
    )
  ) {
    return NUTRITION_STILL_LOADING;
  }
  return {
    result: `Прийом "${meal.name || "Без назви"}" за ${ref.date} видалено з журналу`,
    // Знімок самого прийому: `addLogEntry` ідемпотентний за id, повторний
    // undo нічого не дублює.
    undo: () => {
      persistNutritionLog(addLogEntry(loadNutritionLog(), ref.date, meal));
    },
  };
}

export function updateMeal(input: UpdateMealAction["input"]): ChatActionResult {
  const ref = checkMealRef(input?.date, input?.meal_id);
  if (typeof ref === "string") return ref;
  const meal = findMeal(ref.date, ref.mealId);
  if (!meal) {
    return `Прийом (id:${ref.mealId}) за ${ref.date} не знайдено. Перевір id через query_nutrition.`;
  }
  const changes: string[] = [];
  const next = { ...meal, macros: { ...meal.macros } };
  const newName = String(input.name ?? "").trim();
  if (newName) {
    next.name = newName;
    changes.push(`назва → "${newName}"`);
  }
  const macroFields = [
    ["kcal", "ккал"],
    ["protein_g", "білок г"],
    ["fat_g", "жири г"],
    ["carbs_g", "вуглеводи г"],
  ] as const;
  for (const [key, label] of macroFields) {
    const raw = input[key];
    if (raw == null || raw === "") continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      return `Значення «${label}» має бути невідʼємним числом, нічого не змінено.`;
    }
    next.macros[key] = n;
    changes.push(`${label} → ${formatNumberUk(n)}`);
  }
  if (input.meal_type != null && input.meal_type !== "") {
    if (!isMealTypeId(input.meal_type)) {
      return "Тип прийому має бути: breakfast, lunch, dinner або snack. Нічого не змінено.";
    }
    next.mealType = input.meal_type;
    // `label` виводиться з типу: без скидання лишився б старий підпис.
    next.label = "";
    changes.push(`тип → ${input.meal_type}`);
  }
  if (changes.length === 0) return "Немає змін для прийому.";
  if (
    !persistNutritionLog(updateLogEntry(loadNutritionLog(), ref.date, next))
  ) {
    return NUTRITION_STILL_LOADING;
  }
  return {
    result: `Прийом "${next.name || "Без назви"}" за ${ref.date} оновлено: ${changes.join(", ")}`,
    undo: () => {
      persistNutritionLog(updateLogEntry(loadNutritionLog(), ref.date, meal));
    },
  };
}

export function addToPantry(
  input: AddToPantryAction["input"],
): ChatActionResult {
  const rawName = String(input?.name ?? "").trim();
  if (!rawName) return "Потрібна назва продукту.";
  const hasQty = input.qty != null && input.qty !== "";
  const qty = hasQty ? Number(input.qty) : null;
  if (hasQty && (qty === null || !Number.isFinite(qty) || qty <= 0)) {
    return "Кількість має бути додатним числом.";
  }
  const pantries = loadPantries();
  const place = String(input.place ?? "").trim();
  if (place && !pantries.some((p) => p.id === place)) {
    const ids = pantries.map((p) => p.id).join(", ");
    return `Місце "${place}" не знайдено в коморі. Доступні: ${ids}.`;
  }
  const placed = buildPlacedItems(pantries);
  const placeOf = (name: unknown): string =>
    place || resolvePlaceForItem(placed, name);
  const item: PantryItem = {
    id: newPantryItemId(),
    name: rawName,
    qty,
    unit: qty !== null ? normalizeUnit(input.unit) : null,
    notes: null,
  };
  const detail = mergeItemsIntoPlacesDetailed(pantries, [item], placeOf);
  const r = detail.results[0];
  if (!r || r.outcome === "noop") {
    return `"${rawName}" уже є в коморі, змін немає.`;
  }
  if (r.outcome === "dropped") {
    return `Не можу додати "${rawName}": у коморі він лежить в несумісних одиницях. Уточни одиницю й повтори.`;
  }
  if (!persistPantries(undefined, undefined, detail.pantries, null)) {
    return NUTRITION_STILL_LOADING;
  }
  if (r.addedInRowUnit != null) {
    appendNutritionPantryEvent({
      id: null,
      pantryId: r.pantryId ?? place,
      itemId: r.rowId,
      itemKey: canonicalFoodKey(rawName),
      kind: "replenish",
      deltaQty: r.addedInRowUnit,
      absQty: null,
      unit: r.rowUnit,
      source: "chat_tool",
      mealId: null,
    });
  }
  const where = detail.pantries.find((p) => p.id === r.pantryId)?.name;
  const amount =
    r.addedInRowUnit != null
      ? ` (+${formatNumberUk(r.addedInRowUnit)}${r.rowUnit ? ` ${r.rowUnit}` : ""})`
      : "";
  return `Продукт "${rawName}" додано в комору${where ? ` "${where}"` : ""}${amount}`;
}

type Located = {
  catIdx: number;
  itemIdx: number;
  catName: string;
  item: ShoppingItem;
};

function locateShoppingItem(name: string): Located | null {
  const key = name.trim().toLowerCase();
  const list = loadShoppingList();
  for (let catIdx = 0; catIdx < list.categories.length; catIdx++) {
    const cat = list.categories[catIdx];
    if (!cat) continue;
    const itemIdx = cat.items.findIndex(
      (it) =>
        String(it.name || "")
          .trim()
          .toLowerCase() === key,
    );
    const item = cat.items[itemIdx];
    if (item) return { catIdx, itemIdx, catName: cat.name, item };
  }
  return null;
}

function setChecked(itemId: string, checked: boolean): void {
  const list = loadShoppingList();
  persistShoppingList({
    ...list,
    categories: list.categories.map((c) => ({
      ...c,
      items: c.items.map((it) => (it.id === itemId ? { ...it, checked } : it)),
    })),
  });
}

export function checkShoppingItem(
  input: CheckShoppingItemAction["input"],
): ChatActionResult {
  const name = String(input?.name ?? "").trim();
  if (!name) return "Потрібна назва позиції.";
  const found = locateShoppingItem(name);
  if (!found) return `Позицію "${name}" у списку покупок не знайдено.`;
  const want = input.checked !== false;
  const { item } = found;
  if (!!item.checked === want) {
    return `Позиція "${item.name}" уже ${want ? "відмічена купленою" : "без позначки"}.`;
  }
  const list = loadShoppingList();
  const ok = persistShoppingList({
    ...list,
    categories: list.categories.map((c) => ({
      ...c,
      items: c.items.map((it) =>
        it.id === item.id ? { ...it, checked: want } : it,
      ),
    })),
  });
  if (!ok) return NUTRITION_STILL_LOADING;
  return {
    result: `Позицію "${item.name}" ${want ? "відмічено купленою" : "повернуто в «купити»"}`,
    undo: () => setChecked(item.id, !want),
  };
}

export function removeShoppingItem(
  input: RemoveShoppingItemAction["input"],
): ChatActionResult {
  const name = String(input?.name ?? "").trim();
  if (!name) return "Потрібна назва позиції.";
  const found = locateShoppingItem(name);
  if (!found) return `Позицію "${name}" у списку покупок не знайдено.`;
  const { item, catName, itemIdx } = found;
  const list = loadShoppingList();
  const categories = list.categories
    .map((c) =>
      c.name === catName
        ? { ...c, items: c.items.filter((it) => it.id !== item.id) }
        : c,
    )
    .filter((c) => c.items.length > 0);
  if (!persistShoppingList({ ...list, categories })) {
    return NUTRITION_STILL_LOADING;
  }
  return {
    result: `Позицію "${item.name}" прибрано зі списку покупок [${catName}]`,
    // Повертаємо на те саме місце; порожню категорію, яку прибрали разом із
    // позицією, відтворюємо.
    undo: () => {
      const cur = loadShoppingList();
      const cats = cur.categories.map((c) => ({ ...c, items: [...c.items] }));
      let cat = cats.find((c) => c.name === catName);
      if (!cat) {
        cat = { name: catName, items: [] };
        cats.push(cat);
      }
      if (!cat.items.some((it) => it.id === item.id)) {
        cat.items.splice(Math.min(itemIdx, cat.items.length), 0, item);
      }
      persistShoppingList({ ...cur, categories: cats });
    },
  };
}

export function handleNutritionExtraAction(
  action: ChatAction,
): ChatActionResult | undefined {
  switch (action.name) {
    case "delete_meal":
      return deleteMeal((action as DeleteMealAction).input);
    case "update_meal":
      return updateMeal((action as UpdateMealAction).input);
    case "add_to_pantry":
      return addToPantry((action as AddToPantryAction).input);
    case "check_shopping_item":
      return checkShoppingItem((action as CheckShoppingItemAction).input);
    case "remove_shopping_item":
      return removeShoppingItem((action as RemoveShoppingItemAction).input);
    default:
      return undefined;
  }
}
