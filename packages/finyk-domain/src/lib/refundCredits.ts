/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Підтверджене повернення зменшує витрату своєї категорії (рішення власника
 * 2026-11-29, закриває OD-29-4). «Так» на картці «Схоже на повернення»:
 *  1. виключає надходження зі статистики (воно не дохід; наявний механізм
 *     `finyk_excluded_stat_txs`);
 *  2. кладе в `finyk_tx_cats` маркер `refund:<categoryId>` для цього надходження.
 *
 * Нового ключа сховища й нового поля синку немає навмисно: обидва ключі вже
 * синхронізуються. Кредит існує, лише поки ОБИДВІ умови правдиві: надходження
 * у явному excluded-set і маркер у мапі категорій. Тому «Повернути у
 * статистику» (знімає виключення) повертає обидві сторони разом: дохід
 * з'являється, кредит зникає; маркер без виключення нічого не робить.
 *
 * AI-DANGER: кредит зменшує витрату в місяці ПОВЕРНЕННЯ (Europe/Kyiv, вікно
 * задає викликач), а не в місяці покупки. Закритий місяць покупки не
 * перераховується (ADR-0079). Категорія не йде нижче нуля; надлишок
 * (повернення більше за витрату категорії у своєму вікні) відкидається, тож
 * сума категорій і «усього витрат» лишаються рівними.
 *
 * Гроші: кредит у копійках (`number`, ціле), мінус робиться в копійках, у
 * гривні (як усі агрегати Фініка) значення повертається діленням наприкінці.
 */
import { INTERNAL_TRANSFER_ID } from "../constants";
import { txSplitsFor } from "../domain/debtLinkKeys.js";
import { isForeignAccountTx } from "./foreignAccountTx.js";
import { getExpenseCategoryForTransaction } from "./categories.js";
import { netOfRefund, type RefundCredit } from "./refundNet.js";
import type { MerchantRuleIndex } from "./merchantRules.js";
import {
  sanitizeTxSplitList,
  txTimeMs,
  type TxSplitsLike,
} from "./transactions.js";

export { netOfRefund, type RefundCredit };

/** Префікс маркера в `finyk_tx_cats`; справжні id категорій його не мають. */
export const REFUND_CATEGORY_PREFIX = "refund:";

/** Категорія, коли в оригіналу немає ні сплітів, ні відомої категорії. */
export const REFUND_FALLBACK_CATEGORY_ID = "other";

/**
 * Роздільник «попередня явна категорія» всередині маркера:
 * `refund:<cat>|prev:<id>`. Читачі маркера лише тут (`parseRefundCategory`),
 * решта коду бачить рядок як невідомий id, тож додатковий хвіст безпечний.
 */
export const REFUND_PREVIOUS_SEPARATOR = "|prev:";

/**
 * Маркер для `finyk_tx_cats`. `previousCategoryId` - явна категорія, яку
 * людина вже поставила на надходження до підтвердження: маркер її
 * перекриває, тож без запам'ятовування «Повернути у статистику» втратило б її.
 */
export function encodeRefundCategory(
  categoryId: string,
  previousCategoryId?: string | null,
): string {
  const prev =
    previousCategoryId && parseRefundCategory(previousCategoryId) === null
      ? `${REFUND_PREVIOUS_SEPARATOR}${previousCategoryId}`
      : "";
  return `${REFUND_CATEGORY_PREFIX}${categoryId}${prev}`;
}

/** `refund:shopping` (або `refund:shopping|prev:x`) → `shopping`; не маркер → `null`. */
export function parseRefundCategory(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string" || !value.startsWith(REFUND_CATEGORY_PREFIX)) {
    return null;
  }
  const rest = value.slice(REFUND_CATEGORY_PREFIX.length);
  const id = rest.split(REFUND_PREVIOUS_SEPARATOR)[0] ?? "";
  return id ? id : null;
}

/** Попередня явна категорія з маркера (`|prev:<id>`), якщо була. */
export function parseRefundPreviousCategory(
  value: string | null | undefined,
): string | null {
  if (parseRefundCategory(value) === null || typeof value !== "string") {
    return null;
  }
  const at = value.indexOf(REFUND_PREVIOUS_SEPARATOR);
  if (at < 0) return null;
  const prev = value.slice(at + REFUND_PREVIOUS_SEPARATOR.length);
  return prev ? prev : null;
}

/**
 * Значення для показу/передачі назовні: маркер не категорія і не має
 * потрапляти в UI чи до моделі. Маркер → попередня явна категорія (або
 * порожньо), будь-що інше без змін.
 */
export function stripRefundMarker(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  if (parseRefundCategory(value) === null) return value;
  return parseRefundPreviousCategory(value) ?? "";
}

export interface RefundCreditTxLike {
  id: string;
  amount: number;
  time?: number | string | undefined;
  /** Рахунок/валюта: операція не-гривневого картки сюди не входить. */
  currencyCode?: number | undefined;
  operationAmount?: number | undefined;
  accountId?: string | null | undefined;
  _accountId?: string | null | undefined;
}

export interface RefundCreditSources {
  transactions: readonly (RefundCreditTxLike | null | undefined)[] | null;
  /** `finyk_tx_cats` (явні): тут лежить маркер `refund:<categoryId>`. */
  txCategories?:
    Readonly<Record<string, string | undefined>> | null | undefined;
  /** `finyk_excluded_stat_txs`: повернення мусить бути в ньому. */
  excludedStatTxIds?: readonly string[] | null | undefined;
  /** Приховане не рахується ні дохідом, ні кредитом. */
  hiddenTxIds?: readonly string[] | null | undefined;
}

/**
 * Усі чинні кредити. Умови: додатна ненульова сума, маркер у мапі
 * категорій, ID у явному excluded-set, не приховане, не в чужій валюті,
 * є зрозумілий час.
 */
export function collectRefundCredits(src: RefundCreditSources): RefundCredit[] {
  const cats = src.txCategories;
  if (!cats || typeof cats !== "object") return [];
  const excluded = new Set(src.excludedStatTxIds ?? []);
  if (excluded.size === 0) return [];
  const hidden = new Set(src.hiddenTxIds ?? []);
  const out: RefundCredit[] = [];
  for (const tx of src.transactions ?? []) {
    if (!tx || !tx.id) continue;
    if (!excluded.has(tx.id) || hidden.has(tx.id)) continue;
    const categoryId = parseRefundCategory(cats[tx.id]);
    if (!categoryId || categoryId === INTERNAL_TRANSFER_ID) continue;
    const amountMinor = Math.round(tx.amount);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) continue;
    if (isForeignAccountTx(tx)) continue;
    const timeMs = txTimeMs(
      typeof tx.time === "string" ? Number(tx.time) : tx.time,
    );
    if (!Number.isFinite(timeMs) || timeMs <= 0) continue;
    out.push({ txId: tx.id, timeMs, amountMinor, categoryId });
  }
  return out;
}

/** Кредити, чий момент потрапляє у `[start, end)` (мс). */
export function filterRefundCreditsByWindow(
  credits: readonly RefundCredit[] | null | undefined,
  start: number,
  end: number = Number.POSITIVE_INFINITY,
): RefundCredit[] {
  return (credits ?? []).filter((c) => c.timeMs >= start && c.timeMs < end);
}

/** Сума кредитів по ключу категорії, копійки. */
export function sumRefundCreditsByKey(
  credits: readonly RefundCredit[] | null | undefined,
  keyOf: (categoryId: string) => string = (id) => id,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of credits ?? []) {
    const key = keyOf(c.categoryId);
    out.set(key, (out.get(key) ?? 0) + c.amountMinor);
  }
  return out;
}

/**
 * Гривневі кошики категорій мінус кредити. `keyOf` зводить id категорії
 * кредиту до ключа кошика (за замовчуванням тотожно). Кредит категорії без
 * кошика нічого не зменшує. Повертає нову мапу і загальну знятість, копійки.
 */
export function applyRefundCreditsToUahBuckets(
  buckets: Readonly<Record<string, number>>,
  credits: readonly RefundCredit[] | null | undefined,
  keyOf: (categoryId: string) => string = (id) => id,
): {
  buckets: Record<string, number>;
  appliedMinor: number;
  /** Скільки реально знято з кожного кошика, копійки (лише ненульові). */
  appliedMinorByKey: Record<string, number>;
} {
  const next: Record<string, number> = { ...buckets };
  const appliedMinorByKey: Record<string, number> = {};
  let appliedMinor = 0;
  for (const [key, creditMinor] of sumRefundCreditsByKey(credits, keyOf)) {
    const current = next[key];
    if (current === undefined) continue;
    const net = netOfRefund(Math.round(current * 100), creditMinor);
    next[key] = net.spentMinor / 100;
    appliedMinor += net.appliedMinor;
    if (net.appliedMinor > 0) appliedMinorByKey[key] = net.appliedMinor;
  }
  return { buckets: next, appliedMinor, appliedMinorByKey };
}

interface RefundCategoryTxLike {
  id: string;
  description?: string | undefined;
  mcc?: number | undefined;
  categoryId?: string | undefined;
  manual?: boolean | undefined;
  _manual?: boolean | undefined;
  source?: string | undefined;
  time?: string | number | undefined;
}

export interface ResolveRefundCategoryInput {
  /** Витрата, яку повертають (з пропозиції); без неї беремо саме надходження. */
  original?: RefundCategoryTxLike | null | undefined;
  refund: RefundCategoryTxLike;
  txCategories?:
    Readonly<Record<string, string | undefined>> | null | undefined;
  txSplits?: TxSplitsLike | null | undefined;
  customCategories?: readonly unknown[] | undefined;
  merchantRules?: MerchantRuleIndex | null | undefined;
}

/**
 * Категорія, яку зменшує повернення. Порядок:
 *  1. оригінал зі сплітом: категорія найбільшої частки (не переказ);
 *  2. ефективна категорія оригіналу (ручна, правило магазину, MCC);
 *  3. без оригіналу: категоризація самого надходження;
 *  4. невідомо: {@link REFUND_FALLBACK_CATEGORY_ID} (там же лежать витрати
 *     без категорії, тож сума категорій зберігається).
 */
export function resolveRefundCategoryId(
  input: ResolveRefundCategoryInput,
): string {
  const source = input.original ?? input.refund;
  const cats = input.txCategories ?? {};
  if (input.original && input.txSplits) {
    const parts = sanitizeTxSplitList(
      txSplitsFor(input.txSplits, input.original.id),
    ).filter((p) => p.categoryId !== INTERNAL_TRANSFER_ID);
    let best: { categoryId: string; amount: number } | null = null;
    for (const p of parts) {
      if (!p.categoryId) continue;
      const amount = p.amount ?? 0;
      if (!best || amount > best.amount) {
        best = { categoryId: p.categoryId, amount };
      }
    }
    if (best) return best.categoryId;
  }
  const resolved = getExpenseCategoryForTransaction(
    source,
    cats[source.id] ?? null,
    input.customCategories ?? [],
    input.merchantRules,
  ).id;
  if (!resolved || resolved === INTERNAL_TRANSFER_ID) {
    return REFUND_FALLBACK_CATEGORY_ID;
  }
  return resolved;
}
