/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Версія людини для датасету фото страв (спека
 * `docs/work/specs/nutrition-photo-training-dataset.md`): після збереження
 * фото-страви в журнал шлемо назви, вагу й КБЖВ рівно так, як їх збережено.
 * Кадр сервер уже має з analyze-photo і впізнає його за SHA-256 рядка
 * `image_base64.trim()` (той самий вираз, що в `photoRefineGrant.ts`), тож
 * фото вдруге не їде.
 *
 * Фоновий і безшумний: збій ні на що не впливає, а рішення «збирати чи ні»
 * (тумблер у «Згода та дані») приймає сервер.
 */
import type { Meal } from "@sergeant/nutrition-domain";
import { nutritionApi, type NutritionPhotoFeedbackItem } from "@shared/api";

/**
 * Кадр, з яким крок фото віддає результат аналізу: `file` для мініатюри в
 * журналі, `imageBase64` - рядок, що їхав в analyze-photo, ключ кадру в
 * датасеті.
 */
export interface PhotoSource {
  file: File | null;
  imageBase64?: string | null | undefined;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function photoFeedbackItems(
  meals: readonly Meal[],
): NutritionPhotoFeedbackItem[] {
  return meals
    .filter((meal) => meal.name.trim().length > 0)
    .slice(0, 20)
    .map((meal) => ({
      name: meal.name.trim().slice(0, 200),
      grams: meal.amount_g ?? null,
      kcal: meal.macros.kcal ?? null,
      protein_g: meal.macros.protein_g ?? null,
      fat_g: meal.macros.fat_g ?? null,
      carbs_g: meal.macros.carbs_g ?? null,
    }));
}

export function reportPhotoFeedback(
  imageBase64: string | null | undefined,
  meals: readonly Meal[],
): void {
  if (!imageBase64 || typeof crypto === "undefined" || !crypto.subtle) return;
  const items = photoFeedbackItems(meals);
  if (items.length === 0) return;
  void sha256Hex(imageBase64.trim())
    .then((image_sha256) => nutritionApi.photoFeedback({ image_sha256, items }))
    .catch(() => {
      /* фоновий збір: збій нічого не ламає */
    });
}
