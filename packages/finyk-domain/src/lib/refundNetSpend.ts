/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Єдиний спільний розрахунок «витрати періоду мінус повернення» (рішення
 * власника 2026-11-29). Правило, якого мають дотримуватись УСІ екрани:
 *  - по кожній категорії: `max(0, витрата категорії − Σ кредитів категорії)`;
 *  - підсумок = сирий підсумок − Σ реально знятого по категоріях, тобто
 *    завжди дорівнює сумі чистих категорій;
 *  - кредит НІКОЛИ не віднімається від сирого підсумку чи підсумку дня.
 *
 * Категорія резолвиться так само, як у `computeCategorySpendIndex`:
 * сплітами, потім `getExpenseCategoryForTransaction` (ручний override,
 * правила мерчантів через ефективну мапу `txCategories`, MCC).
 *
 * Без кредитів у вікні функція повертає сирий підсумок без жодної зміни, тож
 * користувач без повернень отримує числа бітово ті самі.
 */
import { INTERNAL_TRANSFER_ID } from "../constants";
import { txSplitsFor } from "../domain/debtLinkKeys.js";
import { getExpenseCategoryForTransaction } from "./categories.js";
import { applyRefundCreditsToUahBuckets } from "./refundCredits.js";
import type { RefundCredit } from "./refundNet.js";
import {
  getTxStatAmount,
  sanitizeTxSplitList,
  type SpendingTxLike,
  type TxCategoriesLike,
  type TxSplitsLike,
} from "./transactions.js";

export interface NetSpendInput {
  transactions: readonly (SpendingTxLike | null | undefined)[] | null;
  excludedTxIds?: ReadonlySet<string> | readonly string[] | undefined;
  txSplits?: TxSplitsLike | undefined;
  /** Ефективна мапа категорій (з правилами мерчантів), як в агрегаторах. */
  txCategories?: TxCategoriesLike | undefined;
  customCategories?: readonly unknown[] | undefined;
  /** Кредити, УЖЕ обрізані до вікна періоду. */
  refundCredits?: readonly RefundCredit[] | null | undefined;
  /** Чи входить операція у період (без нього — усі). */
  inWindow?: ((tx: SpendingTxLike) => boolean) | undefined;
  /** Власний кошик операції; без нього канонічна категорія (з розбивкою по сплітах). */
  categoryKey?: ((tx: SpendingTxLike) => string) | undefined;
  /** Кошик кредиту за id його категорії (той самий простір, що `categoryKey`). */
  refundCategoryKey?: ((categoryId: string) => string) | undefined;
}

export interface NetSpendResult {
  /** Чисті витрати категорій, гривні (не округлені). */
  netByCategory: Record<string, number>;
  /** Скільки реально знято по категорії, копійки. */
  appliedMinorByCategory: Record<string, number>;
  appliedTotalMinor: number;
  /** Сирий підсумок (без повернень), гривні; та сама сума, що `calcFinykSpendingTotal`. */
  rawTotal: number;
  /** `rawTotal − appliedTotalMinor / 100`, гривні. */
  netTotal: number;
}

export function netSpendWithRefunds(input: NetSpendInput): NetSpendResult {
  const {
    transactions,
    txSplits = {},
    txCategories = {},
    customCategories = [],
    inWindow,
    categoryKey,
    refundCategoryKey,
  } = input;
  const ex = input.excludedTxIds;
  const excluded =
    ex instanceof Set
      ? ex
      : new Set<string>(Array.isArray(ex) ? (ex as string[]) : []);
  const buckets: Record<string, number> = {};
  let rawTotal = 0;
  for (const tx of transactions ?? []) {
    if (!tx || excluded.has(tx.id) || !(tx.amount < 0)) continue;
    if (inWindow && !inWindow(tx)) continue;
    const amt = getTxStatAmount(tx, txSplits);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    rawTotal += amt;
    if (categoryKey) {
      const k = categoryKey(tx);
      buckets[k] = (buckets[k] ?? 0) + amt;
      continue;
    }
    const parts = sanitizeTxSplitList(txSplitsFor(txSplits, tx.id));
    if (parts.length > 0) {
      for (const p of parts) {
        if (!p.categoryId || !p.amount) continue;
        if (p.categoryId === INTERNAL_TRANSFER_ID) continue;
        buckets[p.categoryId] = (buckets[p.categoryId] ?? 0) + p.amount;
      }
    } else {
      const id = getExpenseCategoryForTransaction(
        tx,
        txCategories[tx.id],
        customCategories,
      ).id;
      buckets[id] = (buckets[id] ?? 0) + Math.abs(tx.amount / 100);
    }
  }
  const net = applyRefundCreditsToUahBuckets(
    buckets,
    input.refundCredits,
    refundCategoryKey,
  );
  return {
    netByCategory: net.buckets,
    appliedMinorByCategory: net.appliedMinorByKey,
    appliedTotalMinor: net.appliedMinor,
    rawTotal,
    // AI-NOTE: віднімання в копійках, бо в гривнях float дає -0 або -1e-12, коли повернення дорівнює витраті.
    netTotal: (Math.round(rawTotal * 100) - net.appliedMinor) / 100,
  };
}

/**
 * Розкладає знятість періоду по днях, щоб стовпчики сумувались у чистий
 * підсумок: спершу в день повернення (не більше за суму дня й суму кредитів
 * того дня), залишок знімається з найпізніших днів. Детерміновано; значення в
 * гривнях (не округлені), розкладка йде в копійках.
 */
export function distributeRefundAcrossDays(
  dailyUah: Readonly<Record<string, number>>,
  creditMinorByDay: Readonly<Record<string, number>>,
  appliedTotalMinor: number,
): Record<string, number> {
  const minor: Record<string, number> = {};
  for (const [k, v] of Object.entries(dailyUah)) minor[k] = Math.round(v * 100);
  let remaining = Math.max(0, Math.round(appliedTotalMinor));
  const take = (day: string, cap: number) => {
    const have = minor[day];
    if (have === undefined || remaining <= 0) return;
    const n = Math.min(have, cap, remaining);
    minor[day] = have - n;
    remaining -= n;
  };
  for (const day of Object.keys(creditMinorByDay).sort()) {
    take(day, creditMinorByDay[day] ?? 0);
  }
  for (const day of Object.keys(minor).sort().reverse()) {
    take(day, remaining);
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(minor)) out[k] = v / 100;
  return out;
}
