/**
 * Спільна база продуктів (spec `docs/work/specs/nutrition-shared-products.md`):
 * поділитися продуктом зі штрихкодом, відкликати внесок, поскаржитись на
 * чужі дані.
 *
 * AI-CONTEXT: внесок і скарга - мутації без кешу на клієнті, тож RQ-ключів
 * тут немає. Сервер сам скидає свій кеш штрихкоду після кожної зміни, і
 * наступний скан бачить нову версію.
 *
 * Status: Active
 * Last validated: 2026-12-14
 */
import { isApiError, nutritionApi } from "@shared/api";
import type { ProductContributionInput } from "@sergeant/shared";
import type { FoodProduct } from "./foodDb/foodDb";

/**
 * `rejected`: сервер відхилив самі дані (422, автоперевірка), і людина
 * може їх виправити. Інакше збій мережі чи сервера: дані в порядку.
 */
export type ShareResult =
  { ok: true } | { ok: false; rejected: boolean; message: string };

/**
 * Ваговий чи внутрішній код магазину (префікс «2») різний для кожної
 * фасовки, тож спільним не буває: сервер такий відхиляє (spec Р2).
 */
export function isShareableBarcode(code: string | null | undefined): boolean {
  return (
    typeof code === "string" && /^\d{8,14}$/.test(code) && !code.startsWith("2")
  );
}

export const SHARE_NEEDS_ALL_FIELDS =
  "Щоб поділитися, заповни всі чотири поля з етикетки або вимкни «Поділитися з усіма».";

const SHARE_FAILED =
  "Не вдалося поділитися продуктом. У тебе він збережений, спробуй змінити його в «Мої продукти».";

function per100Value(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function contributionFromFood(
  food: Pick<FoodProduct, "name" | "brand" | "per100">,
): ProductContributionInput {
  return {
    name: food.name.trim(),
    brand: food.brand?.trim() ? food.brand.trim() : null,
    kcal_100g: per100Value(food.per100.kcal),
    protein_100g: per100Value(food.per100.protein_g),
    fat_100g: per100Value(food.per100.fat_g),
    carbs_100g: per100Value(food.per100.carbs_g),
  };
}

export async function shareFood(
  barcode: string,
  food: Pick<FoodProduct, "name" | "brand" | "per100">,
): Promise<ShareResult> {
  try {
    await nutritionApi.saveContribution(barcode, contributionFromFood(food));
    return { ok: true };
  } catch (err) {
    // 422: автоперевірка (Атвотер, жодного макросу). Текст сервера каже,
    // що саме не так, і людина виправить числа.
    if (isApiError(err) && err.status === 422 && err.serverMessage) {
      return { ok: false, rejected: true, message: err.serverMessage };
    }
    return { ok: false, rejected: false, message: SHARE_FAILED };
  }
}

/** Відкликання мовчазне: продукт у людини вже видалено чи змінено. */
export async function withdrawSharedFood(barcode: string): Promise<void> {
  try {
    await nutritionApi.withdrawContribution(barcode);
  } catch {
    // Внесок лишиться у видачі до наступної спроби; локально все зроблено.
  }
}

export async function reportSharedFood(
  barcode: string,
): Promise<{ ok: true; hidden: boolean } | { ok: false; message: string }> {
  try {
    const res = await nutritionApi.reportContribution(barcode);
    return { ok: true, hidden: res.hidden };
  } catch (err) {
    if (isApiError(err) && err.status === 401) {
      return { ok: false, message: "Увійди, щоб поскаржитися на дані." };
    }
    return {
      ok: false,
      message: "Не вдалося надіслати скаргу. Спробуй ще раз.",
    };
  }
}

/** Штрихкод картки зі скану: `useBarcodeLookup` дає їй id `barcode_<код>`. */
export function barcodeOfScannedFood(id: unknown): string | null {
  const m = /^barcode_(\d{8,14})$/.exec(String(id ?? ""));
  return m?.[1] ?? null;
}
