import { logger } from "@shared/lib";
import { saveRecipeToBook } from "../../../modules/nutrition/lib/recipeBook";
import type { AddRecipeAction } from "./types";

/**
 * `add_recipe`: успіх рапортується лише після того, як IndexedDB-запис
 * завершився. До 2026-12 це був fire-and-forget із безумовним «збережено», і
 * збій збереження людина не бачила. Виконується через async-гілку
 * (`ASYNC_CHAT_ACTION_NAMES` у `serverActions.ts`).
 */
const finiteOrNull = (v: unknown): number | null =>
  v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : [];

export async function handleAddRecipe(
  action: AddRecipeAction,
): Promise<string> {
  const input = action.input;
  const title = String(input?.title ?? "").trim();
  if (!title) return "Потрібна назва рецепту.";
  const payload = {
    title,
    servings: finiteOrNull(input.servings),
    timeMinutes: finiteOrNull(input.time_minutes),
    ingredients: strings(input.ingredients),
    steps: strings(input.steps),
    tips: [],
    macros: {
      kcal: finiteOrNull(input.kcal),
      protein_g: finiteOrNull(input.protein_g),
      fat_g: finiteOrNull(input.fat_g),
      carbs_g: finiteOrNull(input.carbs_g),
    },
  };
  try {
    const saved = await saveRecipeToBook(payload);
    if (saved.ok) return `Рецепт "${title}" збережено в книгу рецептів.`;
    logger.warn("[hubChat] saveRecipeToBook rejected", saved.error);
    return `Не вдалося зберегти рецепт "${title}". Скажи про це людині й запропонуй повторити. НЕ стверджуй, що рецепт збережено.`;
  } catch (err) {
    logger.warn("[hubChat] saveRecipeToBook failed", err);
    return `Не вдалося зберегти рецепт "${title}". НЕ стверджуй, що рецепт збережено.`;
  }
}
