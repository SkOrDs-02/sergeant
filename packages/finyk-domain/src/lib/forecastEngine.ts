import { getExpenseCategoryForTransaction } from "../utils";
import { toKyivISODate } from "@sergeant/shared";
import { INTERNAL_TRANSFER_ID } from "../constants";
import { txSplitsFor } from "../domain/debtLinkKeys";
import { sanitizeTxSplitList, txTimeMs } from "./transactions";
import { getCurrentMonthContext, projectMonthEndSpend } from "../domain/budget";
import type { Category, TxCategoriesMap, TxSplitsMap } from "../domain/types";

/** Мінімальний набір полів транзакції, потрібних прогнозу. */
export interface ForecastTransaction {
  id: string;
  time: number;
  amount: number;
  description?: string;
  mcc?: number;
}

export interface ForecastBudget {
  categoryId: string;
  limit: number;
}

export interface ForecastDailyPoint {
  day: number;
  dayKey: string;
  actual: number | null;
  forecast: number | null;
}

export interface ForecastResult {
  categoryId: string;
  limit: number;
  spent: number;
  forecast: number;
  overLimit: boolean;
  overPercent: number;
  avgPerDay: number;
  daysRemaining: number;
  dailyData: ForecastDailyPoint[];
}

type DailySpendingMap = Record<string, Record<string, number>>;

/**
 * Calculates daily spending per category for the current month.
 * Returns an array of { day: Date, amounts: { [categoryId]: number } }.
 */
function buildDailySpending(
  transactions: ForecastTransaction[],
  txCategories: TxCategoriesMap,
  txSplits: TxSplitsMap,
  customCategories: Category[],
  monthStart: Date,
  today: Date,
): DailySpendingMap {
  const dayMap: DailySpendingMap = {};

  for (const tx of transactions) {
    if (tx.amount >= 0) continue;
    const txDate = new Date(txTimeMs(tx.time));
    if (txDate < monthStart || txDate > today) continue;

    const dayKey = toKyivISODate(txDate);
    if (!dayMap[dayKey]) dayMap[dayKey] = {};

    const splits = sanitizeTxSplitList(txSplitsFor(txSplits, tx.id));
    if (splits.length > 0) {
      for (const s of splits) {
        if (!s.categoryId || s.categoryId === INTERNAL_TRANSFER_ID) continue;
        dayMap[dayKey][s.categoryId] =
          (dayMap[dayKey][s.categoryId] || 0) + (s.amount || 0);
      }
    } else {
      const cat = getExpenseCategoryForTransaction(
        tx,
        txCategories[tx.id],
        customCategories,
      );
      if (cat.id === INTERNAL_TRANSFER_ID) continue;
      const amt = Math.abs(tx.amount / 100);
      dayMap[dayKey][cat.id] = (dayMap[dayKey][cat.id] || 0) + amt;
    }
  }

  return dayMap;
}

/**
 * calcForecast(transactions, categoryLimits, today, txCategories, txSplits, customCategories)
 *
 * Returns an array of forecast results per category.
 */
export function calcForecast(
  transactions: ForecastTransaction[],
  categoryLimits: ForecastBudget[],
  today?: Date,
  txCategories: TxCategoriesMap = {},
  txSplits: TxSplitsMap = {},
  customCategories: Category[] = [],
): ForecastResult[] {
  const now = today || new Date();
  // §1.10: Kyiv-anchored month window (the same one `getCurrentMonthContext`
  // gives Budgets/Overview), not host-local `Date` getters, so the forecast
  // and the rest of Finyk agree on which month/day it currently is.
  const {
    monthStart,
    daysInMonth,
    daysPassed: dayOfMonth,
    daysLeft: daysRemaining,
  } = getCurrentMonthContext(now);
  const daysElapsed = Math.max(1, dayOfMonth);
  const monthPrefix = toKyivISODate(monthStart).slice(0, 7);

  const dailySpending = buildDailySpending(
    transactions,
    txCategories,
    txSplits,
    customCategories,
    monthStart,
    now,
  );

  return categoryLimits.map((budget) => {
    const { categoryId, limit } = budget;

    // Sum actual spent per day for this category
    let rawSpent = 0;
    const dailyActuals: Record<string, number> = {};
    for (const [dayKey, cats] of Object.entries(dailySpending)) {
      const amt = cats[categoryId] || 0;
      dailyActuals[dayKey] = amt;
      rawSpent += amt;
    }
    const spent = Math.round(rawSpent);

    // Темп і прогноз — з точної суми (Р7 спеки аналітики v2), тією самою
    // формулою, що й картки лімітів у web. Мобільний графік малює прогноз
    // з першого дня, тож поріг дня тут 1, а не MIN_FORECAST_DAY.
    const avgPerDay = rawSpent / daysElapsed;
    const forecast = Math.round(
      projectMonthEndSpend(rawSpent, daysElapsed, daysInMonth, 1) ?? rawSpent,
    );

    const overLimit = limit > 0 && forecast > limit;
    const overPercent = overLimit
      ? Math.round(((forecast - limit) / limit) * 100)
      : 0;

    // Build day-by-day chart data for the full month
    const dailyData: ForecastDailyPoint[] = [];
    // Running cumulative for actual
    let cumActual = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const dayKey = `${monthPrefix}-${String(d).padStart(2, "0")}`;
      const isPast = d <= dayOfMonth;

      if (isPast) {
        cumActual += dailyActuals[dayKey] || 0;
        dailyData.push({
          day: d,
          dayKey,
          actual: Math.round(cumActual),
          forecast: null,
        });
      } else {
        const projectedCum = Math.round(
          rawSpent + avgPerDay * (d - dayOfMonth),
        );
        dailyData.push({
          day: d,
          dayKey,
          actual: null,
          forecast: projectedCum,
        });
      }
    }

    // Add a bridge point at today connecting actual to forecast.
    // `dailyData[dayOfMonth - 1]` гарантовано існує: умова `0 < dayOfMonth
    // < daysInMonth` + цикл вище вже наповнив усі дні місяця.
    if (dayOfMonth > 0 && dayOfMonth < daysInMonth) {
      const bridge = dailyData[dayOfMonth - 1];
      if (bridge) bridge.forecast = Math.round(cumActual);
    }

    return {
      categoryId,
      limit,
      spent,
      forecast,
      overLimit,
      overPercent,
      avgPerDay: Math.round(avgPerDay),
      daysRemaining,
      dailyData,
    };
  });
}
