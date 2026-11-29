/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Недобір при списанні з комори: у прийомі було більше, ніж лежало в
 * позиції. Запис прийому не блокується, людина лише чує, чого не вистачило.
 */
import { displayFoodName } from "@sergeant/nutrition-domain";

export interface PantryShortfall {
  itemName: string;
  /** Скільки не вистачило, у грамах. */
  grams: number;
  /** Те саме в одиниці позиції. */
  qty: number;
  unit: string | null;
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

/** «У коморі не вистачило «Гречка»: 350 г». */
export function pantryShortfallMessage(s: PantryShortfall): string {
  const piece = s.unit === "шт" || s.unit === "мл" || s.unit === "л";
  const amount =
    piece || s.grams <= 0
      ? `${round(s.qty)}${s.unit ? ` ${s.unit}` : ""}`
      : `${round(s.grams)} г`;
  return `У коморі не вистачило «${displayFoodName(s.itemName)}»: ${amount}`;
}
