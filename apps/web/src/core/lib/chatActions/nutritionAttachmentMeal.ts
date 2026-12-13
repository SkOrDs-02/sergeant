/**
 * Status: Active
 *
 * Запис їжі, розпізнаної з фото в чаті (спека
 * `docs/work/specs/hubchat-attachments.md`, PR-4). Рядки будує та сама
 * `buildPhotoQuickMeals`, що «Зберегти в журнал» після фото страви в
 * Харчуванні (N позицій дають N рядків, `macroSource: "photoAI"`), а пише
 * той самий шлях, що чат-інструмент `log_meal`: журнал із SQLite-кешу,
 * dual-write. День і прийом за годинником пристрою (ADR-0078), якщо людина
 * не обрала прийом в аркуші.
 */
import { generatePrefixedId, type AttachmentMeal } from "@sergeant/shared";
import {
  isMealTypeId,
  mealTypeByNow,
  todayISODate,
} from "@sergeant/nutrition-domain";
import {
  buildPhotoQuickMeals,
  type PhotoQuickMeals,
} from "../../../modules/nutrition/components/meal-sheet/photoQuickSave";
import {
  addLogEntry,
  loadNutritionLog,
  persistNutritionLog,
} from "../../../modules/nutrition/lib/nutritionStorage";
import { NUTRITION_STILL_LOADING } from "../../../modules/nutrition/lib/nutritionStillLoading";

export class AttachmentMealError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentMealError";
  }
}

/** Рядки журналу або `null`, коли записувати нічого (не їжа, без КБЖВ). */
export function attachmentMealRows(
  meal: AttachmentMeal,
  mealType: string | undefined,
  now: Date = new Date(),
): PhotoQuickMeals | null {
  const type = isMealTypeId(mealType) ? mealType : mealTypeByNow(now);
  // Підказка «це чек / меню» стосується лише не-їжі, у рядки не йде.
  const { notFoodHint: _hint, ...result } = meal;
  return buildPhotoQuickMeals(result, type, generatePrefixedId("m"));
}

export function recordAttachmentMeal(
  meal: AttachmentMeal,
  mealType: string | undefined,
): { title: string; rows: number; mealType: string } {
  const built = attachmentMealRows(meal, mealType);
  if (!built) throw new AttachmentMealError("Записувати нічого.");
  const day = todayISODate();
  let log = loadNutritionLog();
  for (const row of built.meals) log = addLogEntry(log, day, row);
  // data-04: до гідратації запис відхиляється, успіху не рапортуємо.
  if (!persistNutritionLog(log)) {
    throw new AttachmentMealError(NUTRITION_STILL_LOADING);
  }
  return {
    title: built.title,
    rows: built.meals.length,
    mealType: built.meals[0]?.mealType ?? "snack",
  };
}
