import { INTERNAL_TRANSFER_ID } from "../constants";
import { getExpenseCategoryForTransaction } from "./categories.js";
import { txSplitsFor } from "../domain/debtLinkKeys.js";
import { netOfRefund, type RefundCredit } from "./refundNet.js";

/**
 * Мінімальна форма транзакції, достатня для spend-селекторів.
 * Реальний `Transaction` з `domain/types.ts` її розширює — тут
 * лишаємо вузький контракт, щоб функції працювали і з legacy-обʼєктами.
 */
export interface SpendingTxLike {
  id: string;
  amount: number;
  description?: string;
  mcc?: number;
  categoryId?: string | undefined;
}

/**
 * Split однієї транзакції у спліт-мапі. Поля опціональні, щоб прийняти
 * і strict-типізовані (мобільні) payload-и, і легасі `unknown[]` каст з
 * `apps/web` без змін у web-коді.
 */
export interface SpendingSplitLike {
  categoryId?: string;
  amount?: number;
}

export interface SpendingSplit {
  categoryId: string;
  amount: number;
}

export type TxCategoriesLike = Record<string, string | undefined>;
/**
 * Спліт-мапа транзакцій. Значення — довільне `unknown`; функції, що
 * читають сплити, звужують до `SpendingSplitLike[]` у місці використання,
 * щоб і web (`Record<string, unknown>`, `Record<string, unknown[]>`), і
 * mobile (`Record<string, TxSplit[]>`) могли викликати їх без змін.
 */
export type TxSplitsLike = Record<string, unknown>;

// Ефективна сума транзакції для статистики витрат (враховує спліт).
// Якщо є спліт — сумує лише частини що НЕ є внутрішнім переказом.
function readSplits(
  txSplits: TxSplitsLike,
  id: string,
): readonly SpendingSplitLike[] {
  return sanitizeTxSplitList(txSplitsFor(txSplits, id));
}

/** Ключі, які ніколи не стають власними ключами мап з імпортованого JSON. */
const UNSAFE_MAP_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export function isUnsafeMapKey(key: string): boolean {
  return UNSAFE_MAP_KEYS.has(key);
}

/**
 * Сирий список часток спліту → лише валідні: обʼєкт із непорожнім
 * `categoryId` та скінченною додатною числовою `amount` (гривні).
 * Рядки, NaN, ±Infinity, нуль і відʼємні частки відкидаються: інакше
 * `reduce` склеював би їх у рядок (`"0150150"`) чи отруював підсумок NaN.
 */
export function sanitizeTxSplitList(raw: unknown): SpendingSplit[] {
  if (!Array.isArray(raw)) return [];
  const out: SpendingSplit[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const categoryId = r["categoryId"];
    const amount = r["amount"];
    if (typeof categoryId !== "string" || categoryId === "") continue;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
      continue;
    }
    out.push({ categoryId, amount });
  }
  return out;
}

/**
 * Сира мапа `txId → частки` → безпечна мапа: небезпечні ключі
 * (`__proto__` тощо) викинуто, частки пройшли {@link sanitizeTxSplitList},
 * порожні списки відкинуто.
 */
export function sanitizeTxSplitsMap(
  raw: unknown,
): Record<string, SpendingSplitLike[]> {
  const out: Record<string, SpendingSplitLike[]> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isUnsafeMapKey(key)) continue;
    const list = sanitizeTxSplitList(value);
    if (list.length > 0) out[key] = list;
  }
  return out;
}

/**
 * `tx.time` seconds-vs-milliseconds coercion. Finyk stores mono/legacy
 * timestamps as unix seconds, but some sources (import, AI) already hand
 * back milliseconds. `1e10` (~year 2286 in seconds) is the disambiguation
 * threshold — a domain decision that used to sit unnamed in nine call
 * sites across finyk-domain/web/insights (§2.10 audit finding).
 */
export function txTimeMs(time: number | null | undefined): number {
  const raw = time ?? 0;
  if (!Number.isFinite(raw)) return Number.NaN;
  return raw > 1e10 ? raw : raw * 1000;
}

export function getTxStatAmount(
  tx: SpendingTxLike,
  txSplits: TxSplitsLike = {},
): number {
  const splits = readSplits(txSplits, tx.id);
  if (splits.length === 0) return Math.abs(tx.amount / 100);
  return splits
    .filter((s) => s.categoryId !== INTERNAL_TRANSFER_ID)
    .reduce((s, p) => s + (p.amount || 0), 0);
}

// Сума витрат по категорії. txSplits дозволяє розбити одну транзакцію на декілька категорій.
export function calcCategorySpent(
  txs: readonly SpendingTxLike[],
  categoryId: string,
  txCategories: TxCategoriesLike = {},
  txSplits: TxSplitsLike = {},
  customCategories: readonly unknown[] = [],
  refundCredits?: readonly RefundCredit[],
): number {
  const spentExact = txs
    .filter((t) => t.amount < 0)
    .reduce((sum: number, t) => {
      const splits = readSplits(txSplits, t.id);
      if (splits.length > 0) {
        return (
          sum +
          splits
            .filter((s) => s.categoryId === categoryId)
            .reduce((s, p) => s + (p.amount || 0), 0)
        );
      }
      if (
        getExpenseCategoryForTransaction(
          t,
          txCategories[t.id] ?? null,
          customCategories,
        ).id === categoryId
      ) {
        return sum + Math.abs(t.amount / 100);
      }
      return sum;
    }, 0);
  if (!refundCredits?.length) return Math.round(spentExact);
  // Повернення цієї категорії у вікні (його відрізав викликач) зменшує
  // суму, не нижче нуля.
  const creditMinor = refundCredits
    .filter((c) => c.categoryId === categoryId)
    .reduce((s, c) => s + c.amountMinor, 0);
  // Копійки до кінця: віднімаємо точну суму, гривню округляємо один раз
  // (100,50 − 0,50 = 100, а не 101 − 0,50).
  return Math.round(
    netOfRefund(Math.round(spentExact * 100), creditMinor).spentMinor / 100,
  );
}
