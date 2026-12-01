/**
 * Last validated: 2026-11-18
 * Status: Active
 *
 * Три факти з історії банку для хаба новачка (С-4 (б), П-21 (А), спека
 * `docs/work/specs/hub-newcomer-card-and-insights.md`). Рахує код, не модель,
 * тож усе тут рівня «факт» (канон hub-coach § 6.2). Нових порогів немає:
 *
 * - найбільша категорія — `getTopCategories` (той самий селектор, що в
 *   Аналітиці Фініка);
 * - регулярні платежі — `detectRecurring` з його вікнами за замовчуванням
 *   (той самий рушій, що в «Регулярних платежах» Фініка);
 * - третій факт — «найдорожчий день тижня», коли історії три місяці
 *   (число назвав founder, П-21), до того «найбільша разова операція».
 *
 * «Три місяці історії» рахуються від початку покриття дзеркала банку, яке
 * віддає Фінік (`getFinykBankHistoryStart`, `@finyk/lib/bankHistory`):
 * хаб передає його в `historyStartKey`. Без опції (тести, старі виклики)
 * лишається запасна оцінка за найранішою операцією у вході.
 *
 * Вікно показу картки — від першого підключення Monobank, а не від
 * реєстрації (В-2 → (Б)): `isWithinBankFactsWindow`.
 */
import {
  computeCategorySpendIndex,
  getTopCategories,
  selectTopCategoriesFromIndex,
} from "@sergeant/finyk-domain/domain/selectors";
import type {
  Category,
  Transaction,
  TxCategoriesMap,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import { detectRecurring } from "@sergeant/finyk-domain/lib/recurringDetect";
import type { RefundCredit } from "@sergeant/finyk-domain/lib/refundNet";
import {
  distributeRefundAcrossDays,
  netSpendWithRefunds,
  type NetSpendResult,
} from "@sergeant/finyk-domain/lib/refundNetSpend";
import { CHECKLIST_MAX_AGE_DAYS, getAccountAgeDays } from "@sergeant/shared";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";

/** П-21 (А), відповідь founder-а 2026-11-18. */
export const WEEKDAY_FACT_MIN_HISTORY_MONTHS = 3;

export interface BankTopCategoryFact {
  label: string;
  /** Гривні, округлені (як у `getTopCategories`). */
  spent: number;
  /** Частка від усіх витрат, відсотки. */
  pct: number;
}

export interface BankRecurringFact {
  count: number;
  biggestName: string;
  /** Середня сума найбільшого платежу в одиницях валюти (не копійках). */
  biggestAmount: number;
  currency: "UAH" | "USD";
}

export type BankThirdFact =
  | {
      kind: "weekday";
      /** 0 = понеділок … 6 = неділя (київська доба). */
      mondayIndex: number;
      /** Середня витрата на один такий день у вікні, копійки. */
      avgMinor: number;
    }
  | {
      kind: "largest";
      /** Модуль суми найбільшої витрати, копійки. */
      amountMinor: number;
      description: string;
      /** Unix seconds. */
      time: number;
    };

export interface BankHistoryFacts {
  topCategory: BankTopCategoryFact | null;
  recurring: BankRecurringFact | null;
  third: BankThirdFact | null;
}

export interface BankHistoryFactsOptions {
  txCategories?: TxCategoriesMap | undefined;
  txSplits?: TxSplitsMap | undefined;
  customCategories?: Category[] | undefined;
  /** «Зараз», мс. За замовчуванням `Date.now()`. */
  nowMs?: number | undefined;
  /**
   * День-ключ, з якого дзеркало банку суцільне (`getFinykBankHistoryStart`).
   * `null` — Фінік не знає початку історії, тоді «день тижня» не рахується.
   * Без поля — запасна оцінка за найранішою операцією.
   */
  historyStartKey?: string | null | undefined;
  /**
   * Підтверджені повернення (`useFinykStatTransactions().refundCredits`):
   * по категорії net = max(0, витрати − кредити) у київському місяці
   * повернення. Без них (порожньо чи не задано) числа ті самі, що були.
   */
  refundCredits?: readonly RefundCredit[] | undefined;
}

const kyivMonthOfMs = (ms: number): string => getKyivDayKey(ms).slice(0, 7);

/** Нетто повернень по київських місяцях повернення (ключ `YYYY-MM`). */
function refundNetByMonth(
  transactions: readonly Transaction[],
  options: BankHistoryFactsOptions,
): Map<string, { net: NetSpendResult; credits: RefundCredit[] }> {
  const byMonth = new Map<string, RefundCredit[]>();
  for (const c of options.refundCredits ?? []) {
    const key = kyivMonthOfMs(c.timeMs);
    const list = byMonth.get(key);
    if (list) list.push(c);
    else byMonth.set(key, [c]);
  }
  const out = new Map<
    string,
    { net: NetSpendResult; credits: RefundCredit[] }
  >();
  for (const [month, credits] of byMonth) {
    const idsInMonth = new Set<string>();
    for (const t of transactions) {
      if (kyivMonthOfMs(t.time * 1000) === month) idsInMonth.add(t.id);
    }
    const net = netSpendWithRefunds({
      transactions,
      txSplits: options.txSplits as never,
      txCategories: options.txCategories as never,
      customCategories: options.customCategories,
      refundCredits: credits,
      inWindow: (tx) => idsInMonth.has(tx.id),
    });
    out.set(month, { net, credits });
  }
  return out;
}

/**
 * Чи триває «перший тиждень» від першого підключення Monobank (В-2 → (Б),
 * рішення founder-а 2026-11-18): та сама довжина вікна і та сама
 * арифметика цілих днів, що й перший тиждень акаунта
 * (`CHECKLIST_MAX_AGE_DAYS`, `getAccountAgeDays`). `null` — підключення не
 * відоме (давнє, з іншого пристрою): картки немає, щоб «одразу після
 * підключення» не прийшло через рік.
 */
export function isWithinBankFactsWindow(
  connectedAtMs: number | null,
  nowMs: number = Date.now(),
): boolean {
  if (connectedAtMs === null || !Number.isFinite(connectedAtMs)) return false;
  const ageDays = getAccountAgeDays(
    new Date(connectedAtMs).toISOString(),
    nowMs,
  );
  return ageDays !== null && ageDays <= CHECKLIST_MAX_AGE_DAYS;
}

const DAY_MS = 86_400_000;

function dayKeyToUtcMs(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/** Той самий календарний день `months` місяців тому (кінець місяця обрізається). */
export function shiftDayKeyMonths(key: string, months: number): string {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 - months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Чи покриває історія від `historyStartKey` до `todayKey` три місяці. */
export function hasWeekdayFactHistory(
  historyStartKey: string,
  todayKey: string,
): boolean {
  return (
    historyStartKey <=
    shiftDayKeyMonths(todayKey, WEEKDAY_FACT_MIN_HISTORY_MONTHS)
  );
}

function isExpense(tx: Transaction): boolean {
  return Number.isFinite(tx.amount) && tx.amount < 0;
}

/** Знятість кожного місяця повернень розкладається по його днях. */
function refundAdjustedDays(
  dayMinor: Record<string, number>,
  months: ReturnType<typeof refundNetByMonth>,
): Record<string, number> {
  const out: Record<string, number> = { ...dayMinor };
  for (const [month, { net, credits }] of months) {
    const dailyUah: Record<string, number> = {};
    for (const [day, v] of Object.entries(dayMinor)) {
      if (day.startsWith(month)) dailyUah[day] = v / 100;
    }
    const creditByDay: Record<string, number> = {};
    for (const c of credits) {
      const day = getKyivDayKey(c.timeMs);
      creditByDay[day] = (creditByDay[day] ?? 0) + c.amountMinor;
    }
    const adjusted = distributeRefundAcrossDays(
      dailyUah,
      creditByDay,
      net.appliedTotalMinor,
    );
    for (const [day, uah] of Object.entries(adjusted)) {
      out[day] = Math.round(uah * 100);
    }
  }
  return out;
}

function weekdayFact(
  expenses: readonly Transaction[],
  startKey: string,
  todayKey: string,
  adjustDays?: (dayMinor: Record<string, number>) => Record<string, number>,
): BankThirdFact | null {
  const dayMinor: Record<string, number> = {};
  for (const tx of expenses) {
    // Ручний запис, старший за початок дзеркала, лежить поза вікном
    // знаменника: без цього фільтра він роздув би середнє свого дня.
    const dayKey = getKyivDayKey(tx.time * 1000);
    if (dayKey < startKey) continue;
    dayMinor[dayKey] = (dayMinor[dayKey] ?? 0) + Math.abs(tx.amount);
  }
  const sums = new Array<number>(7).fill(0);
  for (const [dayKey, v] of Object.entries(
    adjustDays ? adjustDays(dayMinor) : dayMinor,
  )) {
    const idx = (new Date(dayKeyToUtcMs(dayKey)).getUTCDay() + 6) % 7;
    sums[idx] = (sums[idx] ?? 0) + v;
  }
  // Знаменник — кількість таких днів тижня у вікні, а не днів з операціями:
  // день, що трапився у вікні на раз більше, не має вигравати кількістю.
  const counts = new Array<number>(7).fill(0);
  const end = dayKeyToUtcMs(todayKey);
  for (let t = dayKeyToUtcMs(startKey); t <= end; t += DAY_MS) {
    const idx = (new Date(t).getUTCDay() + 6) % 7;
    counts[idx] = (counts[idx] ?? 0) + 1;
  }
  let best: BankThirdFact | null = null;
  for (let i = 0; i < 7; i++) {
    const count = counts[i] ?? 0;
    if (count === 0) continue;
    const avgMinor = Math.round((sums[i] ?? 0) / count);
    if (avgMinor <= 0) continue;
    if (!best || (best.kind === "weekday" && avgMinor > best.avgMinor)) {
      best = { kind: "weekday", mondayIndex: i, avgMinor };
    }
  }
  return best;
}

function largestFact(expenses: readonly Transaction[]): BankThirdFact | null {
  let top: Transaction | null = null;
  for (const tx of expenses) {
    if (!top || tx.amount < top.amount) top = tx;
  }
  if (!top) return null;
  return {
    kind: "largest",
    amountMinor: Math.abs(top.amount),
    description: String(top.description ?? "").trim(),
    time: top.time,
  };
}

/**
 * Запасна оцінка глибини: найраніша операція будь-якого знака (місяць лише
 * з надходженнями теж є історією банку).
 */
function earliestDayKey(transactions: readonly Transaction[]): string {
  const earliest = transactions.reduce(
    (min, tx) => (Number.isFinite(tx.time) && tx.time < min ? tx.time : min),
    Number.POSITIVE_INFINITY,
  );
  return getKyivDayKey(earliest * 1000);
}

export function buildBankHistoryFacts(
  transactions: readonly Transaction[],
  options: BankHistoryFactsOptions = {},
): BankHistoryFacts {
  const nowMs = options.nowMs ?? Date.now();
  const expenses = transactions.filter(isExpense);

  const spendOpts = {
    txCategories: options.txCategories,
    txSplits: options.txSplits,
    customCategories: options.customCategories,
  };
  const refundMonths =
    options.refundCredits && options.refundCredits.length > 0
      ? refundNetByMonth(transactions, options)
      : null;
  let top;
  if (refundMonths && refundMonths.size > 0) {
    // Кредит знімає свою категорію в місяці повернення, не нижче нуля;
    // «усього» (знаменник відсотка) падає на реально знятту суму.
    const index = computeCategorySpendIndex(transactions, spendOpts);
    const catSpend = { ...index.catSpend };
    let totalSpent = index.totalSpent;
    for (const { net } of refundMonths.values()) {
      for (const [cat, minor] of Object.entries(net.appliedMinorByCategory)) {
        if (cat in catSpend) catSpend[cat] = (catSpend[cat] ?? 0) - minor / 100;
      }
      totalSpent -= net.appliedTotalMinor / 100;
    }
    top = selectTopCategoriesFromIndex(
      { catSpend, totalSpent },
      options.customCategories ?? [],
      1,
    )[0];
  } else {
    top = getTopCategories(transactions, spendOpts, 1)[0];
  }
  const topCategory: BankTopCategoryFact | null =
    top && top.spent > 0
      ? { label: top.label, spent: top.spent, pct: top.pct }
      : null;

  const candidates = detectRecurring(
    transactions as Parameters<typeof detectRecurring>[0],
    { nowSec: Math.floor(nowMs / 1000) },
  );
  let recurring: BankRecurringFact | null = null;
  if (candidates.length > 0) {
    const biggest = candidates.reduce((a, b) =>
      b.avgAmount > a.avgAmount ? b : a,
    );
    recurring = {
      count: candidates.length,
      biggestName: biggest.displayName || biggest.key,
      biggestAmount: biggest.avgAmount,
      currency: biggest.currency,
    };
  }

  let third: BankThirdFact | null = null;
  if (expenses.length > 0) {
    const todayKey = getKyivDayKey(nowMs);
    const historyStartKey =
      options.historyStartKey !== undefined
        ? options.historyStartKey
        : earliestDayKey(transactions);
    third =
      historyStartKey !== null &&
      hasWeekdayFactHistory(historyStartKey, todayKey)
        ? weekdayFact(
            expenses,
            historyStartKey,
            todayKey,
            refundMonths && refundMonths.size > 0
              ? (dayMinor) => refundAdjustedDays(dayMinor, refundMonths)
              : undefined,
          )
        : largestFact(expenses);
  }

  return { topCategory, recurring, third };
}

export function hasAnyBankHistoryFact(facts: BankHistoryFacts): boolean {
  return Boolean(facts.topCategory || facts.recurring || facts.third);
}
