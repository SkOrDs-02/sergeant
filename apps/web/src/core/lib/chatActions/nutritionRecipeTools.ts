import { formatNumberUk, generatePrefixedId } from "@sergeant/shared";
import {
  addLogEntry,
  deviceTimeOfDay,
  isMealTypeId,
  isValidDayKey,
  mealTypeByNow,
  removeLogEntry,
  todayISODate,
} from "@sergeant/nutrition-domain";
import {
  deleteSavedRecipe,
  listSavedRecipes,
  saveRecipeToBook,
  type SavedRecipe,
} from "../../../modules/nutrition/lib/recipeBook";
import {
  buildRecipeLogEntry,
  recipeMeal,
} from "../../../modules/nutrition/lib/recipeLogging";
import {
  loadNutritionLog,
  persistNutritionLog,
} from "../../../modules/nutrition/lib/nutritionStorage";
import { NUTRITION_STILL_LOADING } from "../../../modules/nutrition/lib/nutritionStillLoading";
import type {
  ChatActionResult,
  DeleteRecipeAction,
  LogRecipeAction,
  QueryRecipesAction,
} from "./types";

/**
 * Книга рецептів у чаті: перегляд з id, видалення зі знімком для undo, запис
 * рецепта як прийому їжі. Усі три async (IndexedDB), тож ідуть через
 * `ASYNC_CHAT_ACTION_NAMES` у `serverActions.ts`. КБЖВ рецепта зберігається
 * НА ПОРЦІЮ; запис множить її на кількість порцій тим самим будівельником
 * `buildRecipeLogEntry`, що й екран «Мої рецепти».
 */

const MAX_SERVINGS = 50;

const RECIPE_NOT_FOUND = (id: string) =>
  `Рецепт (id:${id}) не знайдено. Перевір id через query_recipes.`;

const num = (v: number | null | undefined): string =>
  formatNumberUk(Math.round((v ?? 0) * 10) / 10);

function macrosLine(r: SavedRecipe): string {
  const m = r.macros;
  if (m.kcal == null) return "КБЖВ не задано";
  return `на порцію ${num(m.kcal)} ккал, Б ${num(m.protein_g)} / Ж ${num(m.fat_g)} / В ${num(m.carbs_g)}`;
}

async function findRecipe(rawId: unknown): Promise<SavedRecipe | string> {
  const id = String(rawId ?? "").trim();
  if (!id) return "Потрібен recipe_id (з query_recipes).";
  const found = (await listSavedRecipes()).find((r) => r.id === id);
  return found ?? RECIPE_NOT_FOUND(id);
}

export async function queryRecipes(
  input: QueryRecipesAction["input"],
): Promise<string> {
  const all = await listSavedRecipes();
  if (all.length === 0) return "У книзі рецептів порожньо.";
  const q = String(input?.query ?? "")
    .trim()
    .toLowerCase();
  const list = q ? all.filter((r) => r.title.toLowerCase().includes(q)) : all;
  if (list.length === 0) return `Рецептів за запитом "${input.query}" немає.`;
  const lines = list.map((r) => {
    const servings = r.servings
      ? `${num(r.servings)} порц.`
      : "порції не задано";
    return `- ${r.title} (id:${r.id}): ${servings}, ${macrosLine(r)}`;
  });
  return `Рецепти (${list.length}):\n${lines.join("\n")}`;
}

export async function deleteRecipe(
  input: DeleteRecipeAction["input"],
): Promise<ChatActionResult> {
  const recipe = await findRecipe(input?.recipe_id);
  if (typeof recipe === "string") return recipe;
  if (!(await deleteSavedRecipe(recipe.id))) {
    return `Не вдалося видалити рецепт "${recipe.title}". НЕ стверджуй, що його видалено.`;
  }
  return {
    result: `Рецепт "${recipe.title}" видалено з книги`,
    // Той самий id і `createdAt`: повторне збереження просто повертає запис.
    undo: () => {
      void saveRecipeToBook(recipe);
    },
  };
}

export async function logRecipe(
  input: LogRecipeAction["input"],
): Promise<ChatActionResult> {
  const recipe = await findRecipe(input?.recipe_id);
  if (typeof recipe === "string") return recipe;
  const raw = input.servings;
  const servings = raw == null || raw === "" ? 1 : Number(raw);
  if (!Number.isFinite(servings) || servings <= 0 || servings > MAX_SERVINGS) {
    return `Порцій має бути число від 0 до ${MAX_SERVINGS}. Нічого не записано.`;
  }
  if (recipe.macros.kcal == null) {
    return `У рецепта "${recipe.title}" не задано КБЖВ, записувати нічого. Скажи про це людині: КБЖВ додається в книзі рецептів.`;
  }
  const todayKey = todayISODate();
  let dayKey = todayKey;
  if (input.date != null && String(input.date).trim() !== "") {
    const d = String(input.date).trim();
    if (!isValidDayKey(d)) return "Дата має бути у форматі YYYY-MM-DD.";
    if (d > todayKey) return "Не можу записати їжу на майбутній день.";
    dayKey = d;
  }
  const now = new Date();
  const entry = buildRecipeLogEntry(recipe, "portions", servings, null);
  const mealId = generatePrefixedId("m");
  const meal = recipeMeal(recipe.title, entry, {
    id: mealId,
    mealType: isMealTypeId(input.meal_type)
      ? input.meal_type
      : mealTypeByNow(now),
    time: deviceTimeOfDay(now),
  });
  if (!persistNutritionLog(addLogEntry(loadNutritionLog(), dayKey, meal))) {
    return NUTRITION_STILL_LOADING;
  }
  const dayNote = dayKey === todayKey ? "" : ` (${dayKey})`;
  return {
    result: `Рецепт "${recipe.title}" записано${dayNote}: ${num(servings)} порц., ${num(entry.macros.kcal)} ккал, Б ${num(entry.macros.protein_g)} / Ж ${num(entry.macros.fat_g)} / В ${num(entry.macros.carbs_g)}`,
    undo: () => {
      persistNutritionLog(removeLogEntry(loadNutritionLog(), dayKey, mealId));
    },
  };
}
