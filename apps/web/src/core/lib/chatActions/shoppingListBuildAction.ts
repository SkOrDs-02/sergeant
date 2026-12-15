/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Виконавець `build_shopping_list` (рішення власника 2026-12-14): та сама
 * генерація, що й кнопка «Скласти список» у картці списку покупок
 * (`useNutritionRemoteActions.generateShoppingList`), але з чату. Джерело —
 * збережений тижневий план або позначені рецепти книги; сервер віддає ПОВНУ
 * потребу, комору віднімає клієнт (`calculateShoppingList`), ручні позиції
 * переживають регенерацію (`mergeGeneratedShoppingList`).
 *
 * AI-CONTEXT: асинхронний (мережа + IndexedDB рецептів), тож живе в
 * async-гілці `serverActions.ts`. Кожен виклик коштує одну AI-дію Їжі
 * (`POST /api/nutrition/shopping-list` стоїть за `requireAiQuota`), так само
 * як кнопка. Undo повертає список до виклику цілком.
 */
import { buildPlacedItems } from "@sergeant/nutrition-domain";
import { apiClient } from "../../../shared/api";
import { isQuotaError } from "../../billing/quotaError";
import { loadPantries } from "../../../modules/nutrition/lib/nutritionStorage";
import { loadWeekPlan } from "../../../modules/nutrition/lib/planStorage";
import {
  listSavedRecipes,
  type SavedRecipe,
} from "../../../modules/nutrition/lib/recipeBook";
import { adaptShoppingCategories } from "../../../modules/nutrition/lib/remoteActionsHelpers";
import {
  SHOPPING_RECIPES_MAX,
  toShoppingRecipe,
} from "../../../modules/nutrition/lib/shoppingRecipes";
import {
  loadShoppingList,
  mergeGeneratedShoppingList,
  persistShoppingList,
} from "../../../modules/nutrition/lib/shoppingListStorage";
import { getShoppingPantryMathEnabled } from "../../../modules/nutrition/lib/shoppingPantryMathToggle";
import {
  calculateShoppingList,
  toBuyItems,
} from "../../../modules/nutrition/lib/shoppingToBuy";
import { NUTRITION_STILL_LOADING } from "../../../modules/nutrition/lib/nutritionStillLoading";
import type { BuildShoppingListAction, ChatActionResult } from "./types";

/** Стільки ж, скільки шле картка: довша комора промпту не потрібна. */
const PANTRY_MAX = 50;
/** Скільки позицій перелічуємо моделі; решту лише рахуємо. */
const LIST_CAP = 25;

function capped(names: readonly string[]): string {
  const shown = names.slice(0, LIST_CAP).join(", ");
  return names.length > LIST_CAP
    ? `${shown} (показано ${LIST_CAP} з ${names.length})`
    : shown;
}

function recipeRefsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const refs = raw.map((x) => String(x ?? "").trim()).filter(Boolean);
  return [...new Set(refs)];
}

function titleKey(s: string): string {
  return s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Рецепт за id або назвою. Назва дозволена, щоб «склади список із борщу»
 * вкладалось в один хід: інакше модель спершу кличе `query_recipes`, а
 * другого раунду інструментів після нього немає (лише після
 * `find_transaction`), і синтез переказував список, якого не складали
 * (живий прогін 2026-12-14). Точний збіг назви важить більше за входження.
 */
function findRecipe(
  all: readonly SavedRecipe[],
  ref: string,
): SavedRecipe | undefined {
  const byId = all.find((r) => r.id === ref);
  if (byId) return byId;
  const key = titleKey(ref);
  return (
    all.find((r) => titleKey(r.title) === key) ??
    all.find((r) => titleKey(r.title).includes(key))
  );
}

type Source =
  | { kind: "week_plan"; body: { weekPlan: unknown }; label: string }
  | {
      kind: "recipes";
      body: { recipes: unknown[] };
      label: string;
      /** Назви, яких у книзі немає: чесно кажемо, що їх не врахували. */
      skipped?: string;
    };

async function resolveSource(
  input: BuildShoppingListAction["input"],
): Promise<Source | string> {
  const refs = recipeRefsOf(input?.recipes);
  const wantRecipes =
    input?.source === "recipes" || (input?.source == null && refs.length > 0);

  if (!wantRecipes) {
    const plan = loadWeekPlan()?.plan;
    if (!plan || !Array.isArray(plan.days) || plan.days.length === 0) {
      return "Немає тижневого плану харчування, тож скласти з нього список не можу. (для моделі: запропонуй скласти тижневий план в Їжі або список із рецептів книги: source=recipes з їхніми назвами)";
    }
    return {
      kind: "week_plan",
      body: { weekPlan: plan },
      label: "з тижневого плану",
    };
  }

  if (refs.length === 0) {
    return "Потрібні назви або id рецептів (recipes).";
  }
  const all = await listSavedRecipes();
  const picked: SavedRecipe[] = [];
  const missing: string[] = [];
  for (const ref of refs) {
    const r = findRecipe(all, ref);
    if (!r) missing.push(ref);
    else if (!picked.includes(r)) picked.push(r);
  }
  if (picked.length === 0) {
    return `Рецептів ${refs.map((r) => `«${r}»`).join(", ")} у книзі не знайдено. (для моделі: перелік є в query_recipes)`;
  }
  const used = picked.slice(0, SHOPPING_RECIPES_MAX);
  const titles = used.map((r) => `«${r.title}»`).join(", ");
  const skipped =
    missing.length > 0
      ? ` Цих рецептів немає в книзі: ${missing.map((m) => `«${m}»`).join(", ")}.`
      : "";
  return {
    kind: "recipes",
    body: { recipes: used.map(toShoppingRecipe) },
    label: `з рецептів ${titles}`,
    ...(skipped ? { skipped } : {}),
  };
}

/** Крапка в кінці речення, без подвоєння після «ст.л.». */
function endSentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export async function buildShoppingListChat(
  action: BuildShoppingListAction,
): Promise<ChatActionResult> {
  const source = await resolveSource(action.input ?? {});
  if (typeof source === "string") return source;

  const pantryItems = buildPlacedItems(loadPantries());
  let categories;
  try {
    const data = await apiClient.nutrition.shoppingList({
      pantryItems: pantryItems.slice(0, PANTRY_MAX),
      pantryHandledByClient: true,
      locale: "uk-UA",
      ...source.body,
    });
    categories = Array.isArray(data?.categories)
      ? adaptShoppingCategories(data.categories).filter(
          (c) => c.items.length > 0,
        )
      : [];
  } catch (err) {
    if (isQuotaError(err, "AI_QUOTA")) {
      return "Не вдалося скласти список покупок: ліміт AI-дій на цей тиждень вичерпано.";
    }
    return "Не вдалося скласти список покупок: сервер не відповів. Спробуй ще раз.";
  }
  if (categories.length === 0) {
    // Сервер віддає повну потребу, тож порожньо означає збій моделі, а не
    // «усе вдома» (так само читає картка).
    return "Не вдалося скласти список з цього джерела: модель повернула порожній список. Спробуй ще раз.";
  }

  const before = loadShoppingList();
  const next = mergeGeneratedShoppingList(before, categories);
  if (!persistShoppingList(next)) return NUTRITION_STILL_LOADING;

  const calculated = calculateShoppingList(
    next,
    pantryItems,
    getShoppingPantryMathEnabled(),
  );
  const buy = toBuyItems(calculated).map((i) =>
    i.quantity ? `${i.name} ${i.quantity}` : i.name,
  );
  const atHome = calculated.athome.map((i) => i.name);
  const atHomeLine =
    atHome.length > 0
      ? ` Вже є вдома, не купувати (${atHome.length}): ${endSentence(capped(atHome))}`
      : "";
  const buyLine =
    buy.length > 0
      ? `купити (${buy.length}): ${endSentence(capped(buy))}`
      : "купувати нічого, усе є в коморі.";
  return {
    result: `Склав список покупок ${source.label}: ${buyLine}${atHomeLine}${source.kind === "recipes" ? (source.skipped ?? "") : ""}`,
    undo: () => {
      persistShoppingList(before);
    },
  };
}
