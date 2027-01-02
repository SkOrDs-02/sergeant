// Pure analytics selectors for the Finyk module.
// Every function here is a pure projection from the passed-in data —
// no `localStorage`, no `window`, no side effects — so it is safe to
// wrap in `useMemo` or call from tests.
import {
  getTxStatAmount,
  getExpenseCategoryForTransaction,
  resolveExpenseCategoryMeta,
  txTimeMs,
} from "../utils";
import { INTERNAL_TRANSFER_ID } from "../constants";
import { normalizeMerchantKey } from "../lib/recurringDetect";
import { applyRefundCreditsToUahBuckets } from "../lib/refundCredits";
import { type RefundCredit } from "../lib/refundNet";
import { netSpendWithRefunds } from "../lib/refundNetSpend";
import { sanitizeTxSplitList, type SpendingTxLike } from "../lib/transactions";
import type {
  AmountDelta,
  AnalyticsResult,
  Category,
  CategorySpendIndex,
  MerchantStat,
  MonthFilter,
  MonthlySummary,
  PeriodComparison,
  SelectorOptions,
  TopCategory,
  Transaction,
  TrendComparison,
  TxSplit,
  TxSplitsMap,
} from "./types";
import { getCatColor } from "./categories";
import { txSplitsFor } from "./debtLinkKeys";
import { formatNumberUk, toKyivISODate } from "@sergeant/shared";
import { periodOf, periodWindow } from "./analyticsPeriod";

type MonthPredicate = (tx: Transaction | null | undefined) => boolean;

// Фінансовий місяць починається опівночі за Києвом. Вікно обчислюється
// один раз для всього списку. Без фільтра місяця беруться всі операції.
function buildMonthPredicate(month: MonthFilter): MonthPredicate | null {
  const parsed = parseMonthFilter(month);
  if (!parsed) return null;
  const { year, month: monthNumber } = parsed;
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(monthNumber) ||
    monthNumber < 1 ||
    monthNumber > 12
  ) {
    return () => false;
  }
  const key = `${formatMonthKey(year, monthNumber)}-01`;
  const { startMs, endMs } = periodWindow(periodOf("month", key));
  return (tx) => {
    if (!tx || !tx.time) return false;
    const timeMs = txTimeMs(tx.time);
    return timeMs >= startMs && timeMs < endMs;
  };
}

// Normalize the optional filter bag so selectors can accept either a
// plain options object or a shorthand month string as their second arg.
function normalizeOpts(
  optsOrMonth: SelectorOptions | string | null | undefined,
): SelectorOptions {
  if (optsOrMonth == null) return {};
  if (typeof optsOrMonth === "string") return { month: optsOrMonth };
  return optsOrMonth;
}

// Кредити повернень, що потрапляють у місяць (та сама календарна логіка, що
// й у `buildMonthPredicate`); без фільтра місяця беруться всі.
function refundCreditsInMonth(
  credits: readonly RefundCredit[] | undefined,
  inMonth: MonthPredicate | null,
): RefundCredit[] {
  if (!credits?.length) return [];
  if (!inMonth) return [...credits];
  return credits.filter((c) =>
    inMonth({ time: c.timeMs / 1000 } as Transaction),
  );
}

function toExcludedSet(
  excluded: SelectorOptions["excludedTxIds"],
): Set<string> {
  if (excluded instanceof Set) return excluded;
  return new Set<string>(excluded || []);
}

// Aggregated totals for a list of transactions (optionally scoped to
// a single calendar month). Pure — never touches storage.
export function getMonthlySummary(
  transactions: readonly Transaction[] | null | undefined,
  optsOrMonth?: SelectorOptions | string | null,
): MonthlySummary {
  const opts = normalizeOpts(optsOrMonth);
  const {
    excludedTxIds = new Set<string>(),
    txSplits = {} as TxSplitsMap,
    month = null,
    refundCredits,
    txCategories = {},
    customCategories = [] as Category[],
  } = opts;
  const list = Array.isArray(transactions) ? transactions : [];
  const excluded = toExcludedSet(excludedTxIds);
  const inMonth = buildMonthPredicate(month);
  let spent = 0;
  let income = 0;
  let txCount = 0;

  for (const tx of list) {
    if (!tx || excluded.has(tx.id)) continue;
    if (inMonth && !inMonth(tx)) continue;
    txCount++;
    if (tx.amount < 0) spent += getTxStatAmount(tx, txSplits);
    else income += tx.amount / 100;
  }

  // Повернення знімають витрати СВОЄЇ категорії в місяці повернення, не
  // нижче нуля (`netSpendWithRefunds`); дохід без змін (саме повернення
  // виключене зі статистики й доходом не стало).
  const monthCredits = refundCreditsInMonth(refundCredits, inMonth);
  if (monthCredits.length > 0) {
    spent = netSpendWithRefunds({
      transactions: list as readonly SpendingTxLike[],
      excludedTxIds: excluded,
      txSplits,
      txCategories,
      customCategories,
      refundCredits: monthCredits,
      inWindow: inMonth
        ? (tx) => inMonth(tx as unknown as Transaction)
        : undefined,
    }).netTotal;
  }

  // Точні копійки лишаються поруч із округленими гривнями: відсотки,
  // дельти й середні рахуються з них, а не з того, що показано на екрані.
  const spentMinor = Math.round(spent * 100);
  const incomeMinor = Math.round(income * 100);
  // Баланс із точних копійок, округлення лише результату (канон § 6.1):
  // 300,80 − 130,45 = 170,35 → «+170», а не 301 − 130 = «+171».
  const balance = Math.round((incomeMinor - spentMinor) / 100);
  spent = Math.round(spent);
  income = Math.round(income);
  // `spent`/`income` keep backwards compatibility with existing callers,
  // `totalExpense`/`totalIncome` expose the same numbers under the
  // public selector contract.
  return {
    spent,
    income,
    balance,
    txCount,
    totalExpense: spent,
    totalIncome: income,
    spentMinor,
    incomeMinor,
  };
}

// Heaviest step of category analytics: iterates every expense transaction
// once, resolves a category per tx (or per split) and aggregates spend.
// Shared by `getTopCategories` / `getCategoryDistribution` / hooks so the
// transaction list is scanned at most once per (tx + filters) change.
export function computeCategorySpendIndex(
  transactions: readonly Transaction[] | null | undefined,
  {
    txCategories = {},
    txSplits = {} as TxSplitsMap,
    customCategories = [] as Category[],
    excludedTxIds = new Set<string>(),
    month = null,
    refundCredits,
  }: SelectorOptions = {},
): CategorySpendIndex {
  const list = Array.isArray(transactions) ? transactions : [];
  const excluded = toExcludedSet(excludedTxIds);
  const inMonth = buildMonthPredicate(month);
  const catSpend: Record<string, number> = {};
  let totalSpent = 0;

  for (const tx of list) {
    if (!tx || excluded.has(tx.id) || tx.amount >= 0) continue;
    if (inMonth && !inMonth(tx)) continue;
    // Той самий санітайзер, що в `getTxStatAmount`: інакше рядкова чи
    // відʼємна частка склеює чи зменшує пай, а підсумок місяця її відкидає.
    const splits = sanitizeTxSplitList(
      txSplitsFor(txSplits, tx.id),
    ) as TxSplit[];
    if (splits.length > 0) {
      for (const s of splits) {
        if (!s.categoryId || !s.amount) continue;
        // Внутрішні перекази не є витратою — пропускаємо частку спліту,
        // узгоджено з `getTxStatAmount`, щоб пай "Категорії" збігався з
        // "Підсумком місяця".
        if (s.categoryId === INTERNAL_TRANSFER_ID) continue;
        catSpend[s.categoryId] = (catSpend[s.categoryId] || 0) + s.amount;
        totalSpent += s.amount;
      }
    } else {
      const cat = getExpenseCategoryForTransaction(
        tx,
        txCategories[tx.id],
        customCategories,
      );
      const amt = Math.abs(tx.amount / 100);
      catSpend[cat.id] = (catSpend[cat.id] || 0) + amt;
      totalSpent += amt;
    }
  }

  const credits = refundCreditsInMonth(refundCredits, inMonth);
  if (credits.length > 0) {
    // Кредит знімає кошик своєї категорії, не нижче нуля; «усього» падає на
    // реально знятту суму, тож сума категорій і підсумок місяця сходяться.
    const net = applyRefundCreditsToUahBuckets(catSpend, credits);
    return {
      catSpend: net.buckets,
      totalSpent: totalSpent - net.appliedMinor / 100,
    };
  }

  return { catSpend, totalSpent };
}

// Pure projection of a precomputed spend index into a sorted category list.
// Cheap (O(k log k) on distinct categories), so it can be re-derived
// whenever `customCategories` (labels/colors) change without re-scanning txs.
function buildCategoryList(
  { catSpend, totalSpent }: CategorySpendIndex,
  customCategories: Category[] = [],
): TopCategory[] {
  return Object.entries(catSpend)
    .map(([categoryId, rawSpent]) => {
      const meta = resolveExpenseCategoryMeta(categoryId, customCategories) || {
        id: categoryId,
        label: "Інше",
      };
      return {
        categoryId,
        label: meta.label,
        spent: Math.round(rawSpent),
        pct: totalSpent > 0 ? Math.round((rawSpent / totalSpent) * 100) : 0,
        color: getCatColor(categoryId, customCategories),
      };
    })
    .sort((a, b) => b.spent - a.spent);
}

// Slice a precomputed category index into top-N entries.
export function selectTopCategoriesFromIndex(
  index: CategorySpendIndex,
  customCategories: Category[] = [],
  limit = 5,
): TopCategory[] {
  return buildCategoryList(index, customCategories).slice(0, limit);
}

// Build a full distribution view (up to 20 categories) with pct
// rebased on the displayed slice.
export function selectCategoryDistributionFromIndex(
  index: CategorySpendIndex,
  customCategories: Category[] = [],
): TopCategory[] {
  const top = buildCategoryList(index, customCategories).slice(0, 20);
  // pct рахуємо від повної суми витрат (а не від видимої топ-20),
  // щоб «довгий хвіст» не інфлейтив долю показаних категорій.
  const total =
    typeof index?.totalSpent === "number" && index.totalSpent > 0
      ? index.totalSpent
      : top.reduce((s, c) => s + c.spent, 0);
  return top.map((c) => ({
    ...c,
    // Частка з точної суми категорії, а не з уже округленої гривні (§ 6.1).
    pct:
      total > 0
        ? Math.round(
            ((index?.catSpend?.[c.categoryId] ?? c.spent) / total) * 100,
          )
        : 0,
    color: c.color || getCatColor(c.categoryId, customCategories),
  }));
}

// Top spending categories. Supports both the documented selector shape
// `getTopCategories(txs, limit)` and the legacy `(txs, opts, limit)` form
// used by older hooks/tests.
export function getTopCategories(
  transactions: readonly Transaction[] | null | undefined,
  optsOrLimit: SelectorOptions | number = {},
  maybeLimit?: number,
): TopCategory[] {
  let opts: SelectorOptions = {};
  let limit = 5;
  if (typeof optsOrLimit === "number") {
    limit = optsOrLimit;
  } else {
    opts = optsOrLimit || {};
    if (typeof maybeLimit === "number") limit = maybeLimit;
  }
  const index = computeCategorySpendIndex(transactions, opts);
  return selectTopCategoriesFromIndex(
    index,
    opts.customCategories || [],
    limit,
  );
}

// Full `category → amount` distribution (returned as a sorted array of
// `{ categoryId, label, spent, pct, color }`).
export function getCategoryDistribution(
  transactions: readonly Transaction[] | null | undefined,
  opts: SelectorOptions = {},
): TopCategory[] {
  const index = computeCategorySpendIndex(transactions, opts);
  return selectCategoryDistributionFromIndex(
    index,
    opts.customCategories || [],
  );
}

/**
 * Частка попередньої суми від поточної, нижче якої відсоток не показуємо:
 * «+946 %» проти місяця з одним записом на 75 ₴ читається як дефект, а не
 * як зміна. Рішення Р4 спеки аналітики v2.
 */
export const MIN_PREV_SHARE_FOR_PCT = 0.1;

/**
 * Чесна дельта двох сум у копійках. Відсоток рахується лише з точних значень
 * і лише коли попередня сума є базою, а не шумом; округлення для показу
 * робить споживач. Єдине місце для цієї формули: Аналітика, звіти й
 * асистент мають давати одне й те саме число.
 */
export function compareAmounts(
  currentMinor: number,
  prevMinor: number,
): AmountDelta {
  const diffMinor = currentMinor - prevMinor;
  const pct =
    prevMinor > 0 && prevMinor >= currentMinor * MIN_PREV_SHARE_FOR_PCT
      ? (diffMinor / prevMinor) * 100
      : null;
  return { diffMinor, pct };
}

function toTrendComparison(
  curr: AnalyticsResult,
  prev: AnalyticsResult,
): TrendComparison {
  const spend = compareAmounts(curr.spentMinor, prev.spentMinor);
  const income = compareAmounts(curr.incomeMinor, prev.incomeMinor);
  return {
    currentSpent: curr.spent,
    prevSpent: prev.spent,
    diff: Math.round(spend.diffMinor / 100),
    diffPct: spend.pct,
    currentIncome: curr.income,
    prevIncome: prev.income,
    incomeDiff: Math.round(income.diffMinor / 100),
    incomeDiffPct: income.pct,
    prevTxCount: prev.txCount,
  };
}

// Compare two monthly summaries and return the absolute and percentage
// delta for both spend and income.
export function getTrendComparison(
  currentMonthTx: readonly Transaction[] | null | undefined,
  previousMonthTx: readonly Transaction[] | null | undefined,
  opts: Pick<
    SelectorOptions,
    | "excludedTxIds"
    | "txSplits"
    | "txCategories"
    | "customCategories"
    | "refundCredits"
    | "prevRefundCredits"
  > = {},
): TrendComparison {
  const {
    excludedTxIds = new Set<string>(),
    txSplits = {} as TxSplitsMap,
    txCategories,
    customCategories,
    refundCredits,
    prevRefundCredits,
  } = opts;
  const curr: AnalyticsResult = getMonthlySummary(currentMonthTx, {
    excludedTxIds,
    txSplits,
    txCategories,
    customCategories,
    refundCredits,
  });
  const prev: AnalyticsResult = getMonthlySummary(previousMonthTx, {
    excludedTxIds,
    txSplits,
    txCategories,
    customCategories,
    refundCredits: prevRefundCredits,
  });
  return toTrendComparison(curr, prev);
}

// Build a "YYYY-MM" tag for a calendar month. Safe for single-digit months
// (pads to `01`..`12`) so lexicographic sorts still line up with chronology.
function formatMonthKey(year: number, month1Based: number): string {
  return `${year}-${String(month1Based).padStart(2, "0")}`;
}

export interface CurrentVsPreviousOptions extends Pick<
  SelectorOptions,
  "excludedTxIds" | "txSplits"
> {
  /** Опорна дата для "поточного" місяця (за замовчуванням — now). */
  now?: Date;
  /**
   * Явний вибір поточного місяця — перевизначає `now`. Формат — як у
   * `MonthFilter`: "YYYY-MM" або `{year, month}`.
   */
  currentMonth?: MonthFilter;
  /**
   * Явний вибір попереднього місяця. За замовчуванням — календарно
   * попередній місяць до `currentMonth`.
   */
  previousMonth?: MonthFilter;
}

// Parse a MonthFilter into `{year, month}` (1-based). Returns null when the
// filter cannot be interpreted — callers fall back to derived months.
function parseMonthFilter(
  month: MonthFilter | undefined,
): { year: number; month: number } | null {
  if (!month) return null;
  if (typeof month === "string") {
    const [ys, ms] = month.split("-");
    const y = Number(ys);
    const m = Number(ms);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return null;
    return { year: y, month: m };
  }
  if (typeof month === "object") {
    const y = Number(month.year);
    const m = Number(month.month);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return null;
    return { year: y, month: m };
  }
  return null;
}

/**
 * Порівняння поточного календарного періоду з попереднім, обчислене з
 * одного списку транзакцій. Корисно, коли у компонентах є тільки
 * `realTx` (поточний стан банку) і не треба тягнути окремий датасет за
 * попередній місяць — селектор сам фільтрує потрібні дати.
 *
 * Повертає ті самі поля, що й `getTrendComparison`, плюс ярлики періодів
 * ("YYYY-MM") для підписів у UI.
 */
export function getCurrentVsPreviousComparison(
  transactions: readonly Transaction[] | null | undefined,
  opts: CurrentVsPreviousOptions = {},
): PeriodComparison {
  const {
    now = new Date(),
    currentMonth,
    previousMonth,
    excludedTxIds = new Set<string>(),
    txSplits = {} as TxSplitsMap,
  } = opts;

  const today = toKyivISODate(now);
  const currentParsed = parseMonthFilter(currentMonth) ?? {
    year: Number(today.slice(0, 4)),
    month: Number(today.slice(5, 7)),
  };
  const previousParsed =
    parseMonthFilter(previousMonth) ??
    (() => {
      const y =
        currentParsed.month === 1 ? currentParsed.year - 1 : currentParsed.year;
      const m = currentParsed.month === 1 ? 12 : currentParsed.month - 1;
      return { year: y, month: m };
    })();

  const currKey = formatMonthKey(currentParsed.year, currentParsed.month);
  const prevKey = formatMonthKey(previousParsed.year, previousParsed.month);

  const curr: AnalyticsResult = getMonthlySummary(transactions, {
    excludedTxIds,
    txSplits,
    month: currentParsed,
  });
  const prev: AnalyticsResult = getMonthlySummary(transactions, {
    excludedTxIds,
    txSplits,
    month: previousParsed,
  });

  return {
    currentMonth: currKey,
    previousMonth: prevKey,
    ...toTrendComparison(curr, prev),
  };
}

/**
 * Варіанти коротких підсумкових фраз для ретро-порівняння.
 * Тримаємо окремі ключі, щоб UI міг підставляти їх без локального
 * конкатенату рядків.
 */
export type ComparisonDirection = "up" | "down" | "equal" | "no_prev";

export interface ComparisonSummary {
  direction: ComparisonDirection;
  /** Коротке речення українською для показу користувачу. */
  text: string;
}

/**
 * Форматує `TrendComparison` (або `PeriodComparison`) у коротку фразу,
 * яку можна показати поряд з цифрами ("На X ₴ більше, ніж торік…").
 * Чиста функція — зручно використовувати і в компонентах, і в тестах.
 */
export function formatComparisonSummary(
  comparison:
    | Pick<TrendComparison, "diff" | "diffPct" | "prevSpent" | "currentSpent">
    | null
    | undefined,
  { prevLabel = "попереднього місяця" }: { prevLabel?: string } = {},
): ComparisonSummary {
  if (!comparison) {
    return { direction: "no_prev", text: "Немає даних за попередній період." };
  }
  const { diff, diffPct, prevSpent, currentSpent } = comparison;
  if (!prevSpent) {
    if (!currentSpent) {
      return {
        direction: "no_prev",
        text: "Витрат ще немає, повернемось, коли зʼявляться дані.",
      };
    }
    return {
      direction: "no_prev",
      text: `У ${prevLabel} витрат не було, порівнювати поки немає з чим.`,
    };
  }
  if (diff === 0) {
    return {
      direction: "equal",
      text: `Витрати такі самі, як у ${prevLabel}.`,
    };
  }
  const absDiff = formatNumberUk(Math.abs(diff), {
    maximumFractionDigits: 0,
  });
  const pctPart =
    diffPct != null && diffPct !== 0
      ? ` (${Math.round(Math.abs(diffPct))}%)`
      : "";
  if (diff > 0) {
    return {
      direction: "up",
      text: `Ви витратили на ${absDiff} ₴${pctPart} більше, ніж у ${prevLabel}.`,
    };
  }
  return {
    direction: "down",
    text: `Ви витратили на ${absDiff} ₴${pctPart} менше, ніж у ${prevLabel}.`,
  };
}

interface TopMerchantsOptions extends SelectorOptions {
  limit?: number;
}

// Top merchants by aggregated expense. Deterministic, pure sort, useful
// both in the UI and in tests.
// Ключ мерчанта (Р16 спеки аналітики v2) той самий, що в детекторі
// регулярних платежів: регістр, пробіли, номери терміналів, тож «Сільпо»
// і «сільпо 12» зводяться однаково, а ручний запис і банківська
// транзакція з однаковою назвою стають одним рядком. Опис без жодного
// слова (самі цифри) лишається окремим рядком за сирою назвою, щоб
// витрата не зникла з топу. Для відображення береться перша зустрінута
// форма.
function merchantGroupKey(name: string): string {
  return (
    normalizeMerchantKey(name) ||
    name.replace(/\s+/g, " ").trim().toLocaleLowerCase("uk-UA")
  );
}

export function getTopMerchants(
  transactions: readonly Transaction[] | null | undefined,
  opts: TopMerchantsOptions | number = {},
  maybeLimit?: number,
): MerchantStat[] {
  const {
    excludedTxIds = new Set<string>(),
    txSplits = {} as TxSplitsMap,
    month = null,
    limit: optsLimit,
  } = typeof opts === "number"
    ? ({ limit: opts } as TopMerchantsOptions)
    : opts || {};
  const limit = typeof maybeLimit === "number" ? maybeLimit : (optsLimit ?? 10);
  const list = Array.isArray(transactions) ? transactions : [];
  const excluded = toExcludedSet(excludedTxIds);
  const inMonth = buildMonthPredicate(month);
  const merchants: Record<string, MerchantStat> = {};

  for (const tx of list) {
    if (!tx || excluded.has(tx.id) || tx.amount >= 0) continue;
    if (inMonth && !inMonth(tx)) continue;
    const raw = (tx.description || "").trim();
    if (!raw) continue;
    const key = merchantGroupKey(raw);
    if (!key) continue;
    // Враховуємо лише чисту частку користувача: якщо транзакція сплітована
    // (напр. оренда з поверненнями від співмешканців), беремо суму не-
    // internal_transfer частин — узгоджено з `getMonthlySummary` /
    // `computeCategorySpendIndex`, щоб цифри у "Топ мерчантах" збігалися з
    // рештою аналітики.
    const amount = getTxStatAmount(tx, txSplits);
    if (!(amount > 0)) continue;
    if (!merchants[key]) {
      merchants[key] = { key, name: raw, count: 0, total: 0, totalMinor: 0 };
    }
    merchants[key].count++;
    merchants[key].total += amount;
  }

  return Object.values(merchants)
    .map((m) => ({
      ...m,
      total: Math.round(m.total),
      totalMinor: Math.round(m.total * 100),
    }))
    .sort((a, b) => b.totalMinor - a.totalMinor)
    .slice(0, limit);
}

export interface MonthlyHistoryEntry {
  month: string;
  transactions: readonly Transaction[];
  excludedTxIds?: Set<string> | Iterable<string>;
  txSplits?: TxSplitsMap;
}

export interface MonthlySpendPoint {
  month: string;
  label: string;
  spent: number;
  income: number;
}

// Reshapes a history of (month, transactions) pairs into the
// [{ month, label, spent, income }] series consumed by the spend chart.
// Uses `getMonthlySummary` so totals stay consistent with the summary card.
export function getMonthlySpendSeries(
  monthlyData: readonly MonthlyHistoryEntry[] | null | undefined,
): MonthlySpendPoint[] {
  if (!Array.isArray(monthlyData)) return [];
  return monthlyData.map(({ month, transactions, excludedTxIds, txSplits }) => {
    const txList = Array.isArray(transactions) ? transactions : [];
    const excluded = toExcludedSet(excludedTxIds);
    const { spent, income } = getMonthlySummary(txList, {
      excludedTxIds: excluded,
      txSplits: txSplits || {},
    });
    const [year, mon] = (month || "").split("-");
    const label =
      year && mon
        ? new Date(Number(year), Number(mon) - 1, 1).toLocaleDateString(
            "uk-UA",
            { month: "short" },
          )
        : month;
    return { month, label, spent, income };
  });
}
