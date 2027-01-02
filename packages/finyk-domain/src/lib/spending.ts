import { filterRefundCreditsByWindow } from "./refundCredits.js";
import {
  distributeRefundAcrossDays,
  netSpendWithRefunds,
} from "./refundNetSpend.js";
import type { RefundCredit } from "./refundNet.js";
import {
  getTxStatAmount,
  txTimeMs,
  type TxCategoriesLike,
  type TxSplitsLike,
  type SpendingTxLike,
} from "./transactions.js";

interface Tx extends SpendingTxLike {
  time?: number;
}

interface SpendingOptions {
  excludedTxIds?: Set<string> | string[];
  txSplits?: TxSplitsLike;
  txCategories?: TxCategoriesLike | undefined;
  customCategories?: readonly unknown[] | undefined;
  /**
   * Підтверджені повернення (`collectRefundCredits`). Правило єдине скрізь
   * (`netSpendWithRefunds`): кредит знімає лише суму СВОЄЇ категорії за
   * період, не нижче нуля; підсумок падає на реально знятту суму. Для
   * категорій потрібні `txCategories` (ефективна мапа) і `customCategories`.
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
    txCategories,
    customCategories,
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
    if (!Number.isFinite(tx.amount) || tx.amount >= 0) continue;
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
    if (inWindow.length > 0) {
      return netSpendWithRefunds({
        transactions: list,
        excludedTxIds: excluded,
        txSplits,
        txCategories,
        customCategories,
        refundCredits: inWindow,
        inWindow: (tx) => Number.isFinite(tx.amount),
      }).netTotal;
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
    txCategories,
    customCategories,
    refundCredits,
  }: SpendingByDateOptions,
): { total: number; daily: Record<string, number> } {
  const daily: Record<string, number> = {};
  const dayOf = (ms: number) => {
    const date = new Date(ms);
    return Number.isFinite(date.getTime()) ? localDateKeyFn(date) : null;
  };
  const list = Array.isArray(transactions) ? transactions : [];
  const excluded =
    excludedTxIds instanceof Set
      ? excludedTxIds
      : new Set(Array.isArray(excludedTxIds) ? excludedTxIds : []);

  for (const tx of list) {
    if (!tx || excluded.has(tx.id)) continue;
    if (!Number.isFinite(tx.amount) || tx.amount >= 0) continue;
    const dk = dayOf(txTimeMs(tx.time));
    if (dk === null || !dateSet.has(dk)) continue;
    const amt = getTxStatAmount(tx, txSplits);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    daily[dk] = (daily[dk] || 0) + amt;
  }

  // Повернення рахується на рівні ПЕРІОДУ й категорії (`netSpendWithRefunds`),
  // а не проти суми дня повернення: день без витрат не губить кредит.
  // Знятість розкладається по днях детерміновано (день повернення, далі
  // найпізніші), тож стовпчики сумуються в той самий підсумок, що й картка.
  const periodCredits: RefundCredit[] = [];
  const creditByDay: Record<string, number> = {};
  for (const credit of refundCredits ?? []) {
    const dk = dayOf(credit.timeMs);
    if (dk === null || !dateSet.has(dk)) continue;
    periodCredits.push(credit);
    creditByDay[dk] = (creditByDay[dk] ?? 0) + credit.amountMinor;
  }
  if (periodCredits.length > 0) {
    const net = netSpendWithRefunds({
      transactions: list,
      excludedTxIds: excluded,
      txSplits,
      txCategories,
      customCategories,
      refundCredits: periodCredits,
      inWindow: (tx) => {
        const dk = dayOf(txTimeMs((tx as Tx).time));
        return Number.isFinite(tx.amount) && dk !== null && dateSet.has(dk);
      },
    });
    const spread = distributeRefundAcrossDays(
      daily,
      creditByDay,
      net.appliedTotalMinor,
    );
    for (const k of Object.keys(spread)) daily[k] = spread[k] ?? 0;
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
    txCategories,
    customCategories,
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
    if (!tx || !Number.isFinite(tx.amount)) continue;
    if (excluded.has(tx.id)) continue;
    const ms = txTimeMs(tx.time);
    if (!Number.isFinite(ms) || ms < start || ms >= end) continue;
    txCount++;
    const raw = tx.amount;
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

  // Підтверджені повернення цього вікна: кредит знімає кошик своєї категорії
  // (не нижче нуля), «усього» падає на ту саму знятість, дохід без змін.
  // Без `categoryKey` кошик канонічний (як в Аналітиці), а не «other».
  let categories = byCategory;
  const windowed = refundCredits?.length
    ? filterRefundCreditsByWindow(refundCredits, start, end)
    : [];
  if (windowed.length > 0) {
    const net = netSpendWithRefunds({
      transactions: list,
      excludedTxIds: excluded,
      txSplits,
      txCategories,
      customCategories,
      refundCredits: windowed,
      inWindow: (tx) => {
        const ms = txTimeMs((tx as Tx).time);
        return (
          Number.isFinite(tx.amount) &&
          Number.isFinite(ms) &&
          ms >= start &&
          ms < end
        );
      },
      categoryKey: categoryKey as ((tx: SpendingTxLike) => string) | undefined,
      refundCategoryKey,
    });
    totalSpent = net.netTotal;
    // Без `categoryKey` форма `byCategory` лишається старою (єдиний «other»).
    categories = categoryKey
      ? net.netByCategory
      : Object.keys(byCategory).length > 0
        ? { other: net.netTotal }
        : byCategory;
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
