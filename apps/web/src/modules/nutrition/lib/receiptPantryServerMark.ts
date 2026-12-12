/**
 * Last validated: 2026-12-06
 * Status: Active
 *
 * Серверна позначка «чек уже застосовано до комори» (міграція 183,
 * `receipts.pantry_applied_at`). Локальна позначка в `receiptPantry.ts`
 * лишається першим рубежем на цьому пристрої; ця пара функцій несе її між
 * пристроями: після запису в комору кажемо серверу, а отримавши чек із
 * позначкою, переносимо її в локальну мапу.
 *
 * AI-CONTEXT: мережа тут навмисно поза `receiptPantry.ts`: той модуль
 * синхронний і чистий від транспорту. Збій запиту не відкочує комору:
 * продукти вже лежать локально, гірший наслідок збою це повторна пропозиція
 * на іншому пристрої, як було до міграції.
 */
import { apiClient } from "../../../shared/api";
import {
  isReceiptPantryApplied,
  markReceiptPantryApplied,
} from "./receiptPantry";

/** Каже серверу, що чек застосовано. Не кидає і не чекає відповіді. */
export function reportReceiptPantryApplied(receiptId: number): void {
  void apiClient.finyk.markReceiptPantryApplied(receiptId).catch(() => {
    // Старий API без ендпоінта або мережа: лишається локальна позначка.
  });
}

/**
 * `true`, коли чек уже застосовано: локально або на іншому пристрої
 * (тоді серверна позначка переноситься в локальну мапу).
 */
export function isReceiptAppliedAnywhere(receipt: {
  id: number;
  pantryAppliedAt?: string | null | undefined;
}): boolean {
  if (isReceiptPantryApplied(receipt.id)) return true;
  if (!receipt.pantryAppliedAt) return false;
  markReceiptPantryApplied(receipt.id);
  return true;
}
