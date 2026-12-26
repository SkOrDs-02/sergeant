/**
 * Last validated: 2026-12-26
 * Status: Active
 *
 * Що з комори списано під конкретний запис журналу: `id` запису → квитанції
 * списання. Потрібно, щоб після видалення страви запропонувати «Повернути в
 * комору» (рішення власника 2026-12-26).
 *
 * AI-CONTEXT: лише точний звʼязок за `id`, ніколи за назвою. Для записів,
 * зроблених до появи цього сховища, квитанції немає, і повернення не
 * пропонуємо. Квитанція одноразова: повернення будь-яким
 * шляхом (`revertConsume`) її стирає. Сховище локальне для пристрою: подія
 * `consume` несе `mealId` і в синхронізований журнал, але журнал клієнт
 * поки не читає (ADR-0077).
 */
import {
  safeReadLSDurable,
  safeWriteLSDurable,
} from "@shared/lib/storage/storage";
import type { PantryConsumeReceipt } from "../hooks/usePantryConsumeWrite";

export const MEAL_PANTRY_RECEIPTS_KEY = "nutrition_meal_pantry_receipts_v1";
const MEALS_CAP = 300;

interface Entry {
  mealId: string;
  receipts: PantryConsumeReceipt[];
}

function isReceipt(x: unknown): x is PantryConsumeReceipt {
  if (!x || typeof x !== "object") return false;
  const r = x as Partial<PantryConsumeReceipt>;
  return (
    typeof r.id === "string" &&
    typeof r.pantryId === "string" &&
    typeof r.itemKey === "string" &&
    typeof r.deducted === "number" &&
    typeof r.before?.name === "string"
  );
}

/** Від найстаріших до найновіших: зайві відпадають з початку. */
function read(): Entry[] {
  const raw = safeReadLSDurable<unknown>(MEAL_PANTRY_RECEIPTS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x: Partial<Entry> | null) =>
    typeof x?.mealId === "string" && Array.isArray(x.receipts)
      ? [{ mealId: x.mealId, receipts: x.receipts.filter(isReceipt) }]
      : [],
  );
}

export function mealPantryReceipts(mealId: string): PantryConsumeReceipt[] {
  return read().find((e) => e.mealId === mealId)?.receipts ?? [];
}

export function rememberMealPantryReceipt(
  mealId: string,
  receipt: PantryConsumeReceipt,
): void {
  const entries = read();
  const known = entries.find((e) => e.mealId === mealId);
  if (known) known.receipts.push(receipt);
  else entries.push({ mealId, receipts: [receipt] });
  safeWriteLSDurable(MEAL_PANTRY_RECEIPTS_KEY, entries.slice(-MEALS_CAP));
}

export function forgetPantryReceipt(receiptId: string): void {
  const entries = read();
  if (!entries.some((e) => e.receipts.some((r) => r.id === receiptId))) return;
  safeWriteLSDurable(
    MEAL_PANTRY_RECEIPTS_KEY,
    entries
      .map((e) => ({
        ...e,
        receipts: e.receipts.filter((r) => r.id !== receiptId),
      }))
      .filter((e) => e.receipts.length > 0),
  );
}
