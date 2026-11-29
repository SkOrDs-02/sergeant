import {
  applyRefundCreditsToUahBuckets,
  filterRefundCreditsByWindow,
} from "./refundCredits.js";
import { netOfRefund, type RefundCredit } from "./refundNet.js";
import {
  getTxStatAmount,
  txTimeMs,
  type TxSplitsLike,
  type SpendingTxLike,
} from "./transactions.js";

interface Tx extends SpendingTxLike {
  time?: number;
}

interface SpendingOptions {
  excludedTxIds?: Set<string> | string[];
  txSplits?: TxSplitsLike;
  /**
   * Підтверджені повернення (`collectRefundCredits`): зменшують витрати у
   * вікні повернення. У `calcFinykSpendingTotal` / `calcFinykSpendingByDate`
   * категорій немає, тож кредит знімає суму цілком, не нижче нуля; точне
   * клемпування по категорії робить `calcFinykPeriodAggregate`.
   */
  refundCredits?: readonly RefundCredit[] | undefined;
  /** Вікно `[start, end)` (мс) для `refundCredits` у `calcFinykSpendingTotal`. */
  refundWindow?: { start: number; end?: number } | undefined;
}

interface SpendingByDateOptions extends SpendingOptions {
  dateSet: Set<string>;
  localDateKeyFn: (date: Date) => string;
}

/**
 * Сумарні витрати ФІНІК за списком транзакцій, з урахуванням excludedTxIds та
 * txSplits (через getTxStatAmount). Ця функція — єдине джерело правди для
 * підрахунку spent у Overview, Звітах та інших місцях. Повертає float — округлення
 * виконується викликачем при виводі.
 */
export function calcFinykSpendingTotal(
  transactions: Tx[] | null | undefined,
  {
    excludedTxIds,
    txSplits = {},
    refundCredits,
    refundWindow,
  }: SpendingOptions = {},
): number {
  const list = Array.isArray(transactions) ? transactions : [];
  const excluded =
    excludedTxIds instanceof Set
      ? excludedTxIds
      : new Set(Array.isArray(excludedTxIds) ? excludedTxIds : []);
  let total = 0;
  for (const tx of list) {
    if (!tx || excluded.has(tx.id)) continue;
    if (!(tx.amount < 0)) continue;
    const amt = getTxStatAmount(tx, txSplits);
    if (Number.isFinite(amt) && amt > 0) total += amt;
  }
  if (refundCredits?.length) {
    const inWindow = refundWindow
      ? filterRefundCreditsByWindow(
          refundCredits,
          refundWindow.start,
          refundWindow.end,
        )
      : refundCredits;
    const creditMinor = inWindow.reduce((s, c) => s + c.amountMinor, 0);
    if (creditMinor > 0) {
      return netOfRefund(Math.round(total * 100), creditMinor).spentMinor / 100;
    }
  }
  return total;
}

/**
 * Підсумовує витрати ФІНІК у заданому діапазоні дат за тими ж правилами, що й
 * Overview. Повертає {total, daily}, причому total = сума округлених daily —
 * це гарантує, що сума стовпчиків на графіку дорівнює числу в картці.
 */
export function calcFinykSpendingByDate(
  transactions: Tx[],
  {
    excludedTxIds,
    txSplits = {},
    dateSet,
    localDateKeyFn,
    refundCredits,
  }: SpendingByDateOptions,
): { total: number; daily: Record<string, number> } {
  const daily: Record<string, number> = {};
  const list = Array.isArray(transactions) ? transactions : [];
  const excluded =
    excludedTxIds instanceof Set
      ? excludedTxIds
      : new Set(Array.isArray(excludedTxIds) ? excludedTxIds : []);

  for (const tx of list) {
    if (!tx || excluded.has(tx.id)) continue;
    if (!(tx.amount < 0)) continue;
    const dk = localDateKeyFn(new Date(txTimeMs(tx.time)));
    if (!dateSet.has(dk)) continue;
    const amt = getTxStatAmount(tx, txSplits);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    daily[dk] = (daily[dk] || 0) + amt;
  }

  // Повернення знімає суму дня повернення (не нижче нуля, надлишок
  // відкидається): день без витрат не стає «мінусовим».
  for (const credit of refundCredits ?? []) {
    const dk = localDateKeyFn(new Date(credit.timeMs));
    if (!dateSet.has(dk) || daily[dk] === undefined) continue;
    daily[dk] =
      netOfRefund(Math.round(daily[dk] * 100), credit.amountMinor).spentMinor /
      100;
  }

  const dailyRounded: Record<string, number> = {};
  let total = 0;
  for (const k of Object.keys(daily)) {
    // `Object.keys` гарантує, що `daily[k]` визначено, але strict
    // noUncheckedIndexedAccess повертає `T | undefined` — `?? 0` тут
    // safe-fallback для типового задоволення.
    const r = Math.round(daily[k] ?? 0);
    dailyRounded[k] = r;
    total += r;
  }
  return { total, daily: dailyRounded };
}

export interface FinykPeriodAggregate {
  /** Сума витрат у періоді (positive, кругле UAH). */
  totalSpent: number;
  /** Сума надходжень у періоді (positive, кругле UAH). */
  totalIncome: number;
  /** Кількість не виключених транзакцій у періоді (доходи + витрати). */
  txCount: number;
  /**
   * Сума витрат, згрупована за ключем категорії, який повертає
   * `categoryKey`. Якщо `categoryKey` не задано — усі витрати збираються
   * під ключем `"other"`. Значення округлені.
   */
  byCategory: Record<string, number>;
}

export interface FinykPeriodAggregateOptions extends SpendingOptions {
  /** Нижня межа діапазону (мс), включно. */
  start: number;
  /** Верхня межа діапазону (мс), виключно. За замовчуванням +∞. */
  end?: number;
  /**
   * Бакет для транзакції-витрати (amount < 0). Викликається тільки на
   * не виключених expense-транзакціях. Якщо не задано, усі витрати
   * потрапляють у бакет `"other"`.
   */
  categoryKey?: (tx: Tx) => string;
  /**
   * Бакет для кредиту повернення за id його категорії; за замовчуванням
   * тотожний. Мусить повертати той самий простір ключів, що й `categoryKey`
   * (напр. канонічний id), інакше кредит не знайде свій кошик.
   */
  refundCategoryKey?: (categoryId: string) => string;
}

/**
 * Зведення Фінік-транзакцій за період: сумарні витрати/доходи, кількість
 * транзакцій та розподіл витрат за категоріями. Єдиний агрегатор, який
 * мають викликати дашборд-споживачі (`useWeeklyDigest`, `useCoachInsight`,
 * Hub-Reports тощо), щоб не дублювати правила фільтрації (excluded ids,
 * splits, sign-aware sum) у власних реалізаціях.
 */
export function calcFinykPeriodAggregate(
  transactions: Tx[] | null | undefined,
  options: FinykPeriodAggregateOptions,
): FinykPeriodAggregate {
  const {
    start,
    end = Number.POSITIVE_INFINITY,
    excludedTxIds,
    txSplits = {},
    categoryKey,
    refundCredits,
    refundCategoryKey,
  } = options;

  const list = Array.isArray(transactions) ? transactions : [];
  const excluded =
    excludedTxIds instanceof Set
      ? excludedTxIds
      : new Set(Array.isArray(excludedTxIds) ? excludedTxIds : []);

  let totalSpent = 0;
  let totalIncome = 0;
  let txCount = 0;
  const byCategory: Record<string, number> = {};

  for (const tx of list) {
    if (!tx) continue;
    if (excluded.has(tx.id)) continue;
    const ms = txTimeMs(tx.time);
    if (!Number.isFinite(ms) || ms < start || ms >= end) continue;
    txCount++;
    const raw = tx.amount ?? 0;
    if (raw < 0) {
      const amt = getTxStatAmount(tx, txSplits);
      if (!Number.isFinite(amt) || amt <= 0) continue;
      totalSpent += amt;
      const key = categoryKey ? categoryKey(tx) : "other";
      byCategory[key] = (byCategory[key] ?? 0) + amt;
    } else if (raw > 0) {
      totalIncome += raw / 100;
    }
  }

  // Підтверджені повернення цього вікна зменшують кошик своєї категорії
  // (не нижче нуля), «усього» падає на ту саму знятість, дохід без змін.
  let categories = byCategory;
  if (refundCredits?.length) {
    const net = applyRefundCreditsToUahBuckets(
      byCategory,
      filterRefundCreditsByWindow(refundCredits, start, end),
      refundCategoryKey,
    );
    categories = net.buckets;
    totalSpent -= net.appliedMinor / 100;
  }

  const byCategoryRounded: Record<string, number> = {};
  for (const k of Object.keys(categories)) {
    byCategoryRounded[k] = Math.round(categories[k] ?? 0);
  }

  return {
    totalSpent: Math.round(totalSpent),
    totalIncome: Math.round(totalIncome),
    txCount,
    byCategory: byCategoryRounded,
  };
}
