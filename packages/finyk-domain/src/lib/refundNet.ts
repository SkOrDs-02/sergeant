/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Арифметика повернень без залежностей: ціле копійок, не нижче нуля. Окремо
 * від `refundCredits.ts`, щоб `transactions.ts` / `limitCategorySpend.ts` не
 * утворювали цикл імпортів (`refundCredits` читає `transactions`).
 */

/** Підтверджене повернення, готове зменшити категорію. */
export interface RefundCredit {
  txId: string;
  /** Момент надходження, мс (за ним вибирається місяць/день). */
  timeMs: number;
  /** Сума повернення, копійки (ціле, додатне). */
  amountMinor: number;
  categoryId: string;
}

/**
 * Віднімає суму кредитів від копійок витрати без переходу нижче нуля;
 * повертає нове значення і скільки реально знято.
 */
export function netOfRefund(
  spentMinor: number,
  creditMinor: number,
): { spentMinor: number; appliedMinor: number } {
  const spent = Math.max(0, Math.round(spentMinor));
  const applied = Math.min(spent, Math.max(0, Math.round(creditMinor)));
  return { spentMinor: spent - applied, appliedMinor: applied };
}

/** Префікс маркера повернення в `finyk_tx_cats`; справжні id категорій його не мають. */
export const REFUND_CATEGORY_PREFIX = "refund:";
