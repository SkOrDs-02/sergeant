// Pure domain-шар правил і обчислень, повʼязаних з бюджетами.
// Тут немає React-хуків і немає доступу до localStorage — кожна функція є
// чистою проєкцією вхідних даних. Усі UI/хуки мають викликати саме ці
// функції, а не дублювати формули.
import {
  kyivDayEndMs,
  kyivDayStartMs,
  kyivMondayStartMs,
  toKyivISODate,
  formatNumberUk,
} from "@sergeant/shared";
import {
  getTxStatAmount,
  calcMonthlyNeeded,
  type SpendingTxLike,
  type TxCategoriesLike,
  type TxSplitsLike,
} from "../utils";
import { txTimeMs } from "../lib/transactions.js";
import { calcLimitCategorySpent } from "../lib/limitCategorySpend.js";
import type { RefundCredit } from "../lib/refundNet.js";
import type {
  Budget,
  GoalBudget,
  GoalContribution,
  LimitBudget,
  Transaction,
  TxSplitsMap,
} from "./types";

/**
 * Одна шкала порогів ліміту на всіх поверхнях: попередження від 80%,
 * перевищення від 100% (частка витраченого від ліміту).
 *
 * AI-CONTEXT: рішення власника 2026-11-18 (PR-F8 аудиту 2026-09-13,
 * варіант Б). Доти один ліміт мав чотири пороги залежно від екрана:
 * Огляд від 60% (`BUDGET_ALERT_THRESHOLD`, знято), порада на Плануванні
 * від 80%, попередження хабу від 90% (`budgetLimits.ts` у
 * `@sergeant/insights`), перевищення від 100%. Тепер Огляд
 * (`isBudgetAlert`), картка й порада Планування (`calculateLimitUsage`,
 * `limitSignal`, `shouldShowProactiveAdvice`) і хаб (`usage.warnLimit`)
 * читають ці два числа. Пакет спільний із мобайлом: мобільний Огляд
 * (`isBudgetAlert`) теж піднявся з 60% до 80%.
 */
export const LIMIT_THRESHOLDS = { warn: 0.8, over: 1 } as const;

// Поріг попередження: картка ліміту жовтіє, Огляд показує плашку, хаб —
// «майже вичерпано», Планування — проактивну пораду.
export const BUDGET_WARN_THRESHOLD = LIMIT_THRESHOLDS.warn;
// Поріг перевищення: картка червоніє, «Перевищено на», хаб — `budget_over_*`
// і картка перевищення.
export const BUDGET_OVER_THRESHOLD = LIMIT_THRESHOLDS.over;

export type LimitSignal = "ok" | "warn" | "over";

/**
 * Рівень сигналу ліміту за «сирим» відсотком (`pctRaw`, 0..∞). Єдине місце,
 * де відсоток перетворюється на «спокійно / попередження / перевищення».
 */
export function limitSignal(pctRaw: number): LimitSignal {
  if (pctRaw >= BUDGET_OVER_THRESHOLD * 100) return "over";
  if (pctRaw >= BUDGET_WARN_THRESHOLD * 100) return "warn";
  return "ok";
}

// Лише бюджети типу ліміт / ціль — використовується і в Budgets, і в useBudget.
// Type-guard predicate-и звужують `Budget` union до конкретної гілки, тож
// downstream-код читає `categoryId`/`limit`/`targetAmount` типобезпечно без
// cast-ів (page-audit-05 F15).
export function getLimitBudgets(
  budgets: readonly Budget[] | null | undefined,
): LimitBudget[] {
  return Array.isArray(budgets)
    ? budgets
        .filter((b): b is LimitBudget => b?.type === "limit")
        .map(normalizeLimitBudget)
    : [];
}

export type LimitPeriod = "month" | "week" | "one_time";

/**
 * Повний набір категорій ліміту з дедупом і фолбеком на legacy `categoryId`.
 * Канонічна точка читання пари `categoryId`/`categoryIds`: `@sergeant/insights`
 * (`financeContext.ts` § `budgetCategoryIds`) тепер теж викликає цю функцію
 * напряму, а не тримає власну копію (§2.28 audit finding).
 */
export function limitBudgetCategoryIds(
  budget: Pick<
    LimitBudget,
    "categoryId" | "categoryIds" | "categoryTaxonomyVersion"
  >,
): string[] {
  const raw =
    Array.isArray(budget.categoryIds) && budget.categoryIds.length > 0
      ? budget.categoryIds
      : [budget.categoryId];
  const out: string[] = [];
  for (const id of raw) {
    if (typeof id === "string" && id && !out.includes(id)) out.push(id);
  }
  // Чинний ліміт «Покупки» історично включав ручну «Техніку».
  // На read-time зберігаємо його охоплення; нові ліміти мають version=2.
  if (
    budget.categoryTaxonomyVersion !== 2 &&
    out.includes("shopping") &&
    !out.includes("tech")
  ) {
    out.push("tech");
  }
  return out;
}

export function normalizeLimitBudget<T extends LimitBudget>(
  budget: T,
): T & {
  period: LimitPeriod;
  categoryIds: string[];
} {
  const period: LimitPeriod =
    budget.period === "week" || budget.period === "one_time"
      ? budget.period
      : "month";
  // `categoryId` завжди = перша категорія набору: legacy-читачі (mobile,
  // insights, старі бекапи) продовжують бачити валідний одно-категорійний
  // запис без міграції даних.
  const categoryIds = limitBudgetCategoryIds(budget);
  return {
    ...budget,
    period,
    categoryIds,
    categoryId: categoryIds[0] ?? budget.categoryId ?? "",
  };
}

/**
 * Підпис картки ліміту. Пріоритет: власна назва → підпис єдиної категорії →
 * «A + B» для двох → «A + ще N» для трьох і більше. `resolveCategoryLabel`
 * приходить з поверхні (web/mobile мають різні резолвери мета-даних).
 */
export function formatLimitBudgetLabel(
  budget: Pick<LimitBudget, "label" | "categoryId" | "categoryIds">,
  resolveCategoryLabel: (categoryId: string) => string | null | undefined,
): string {
  const custom = budget.label?.trim();
  if (custom) return custom;
  const labels = limitBudgetCategoryIds(budget).map(
    (id) => resolveCategoryLabel(id)?.trim() || id,
  );
  const first = labels[0];
  if (!first) return "";
  if (labels.length === 1) return first;
  if (labels.length === 2) return `${first} + ${labels[1]}`;
  return `${first} + ще ${labels.length - 1}`;
}

/**
 * Наявні ліміти, що перетинаються з набором категорій (рішення «дозволити
 * з попередженням»): перетин НЕ блокує створення, але форма показує підказку,
 * що витрати цих категорій рахуватимуться в обох лімітах.
 */
export function findLimitCategoryOverlaps(
  categoryIds: readonly string[],
  existingBudgets: readonly Budget[] | null | undefined,
  options: { excludeBudgetId?: string } = {},
): { budget: LimitBudget; categoryIds: string[] }[] {
  const wanted = new Set(categoryIds.filter(Boolean));
  if (wanted.size === 0) return [];
  const out: { budget: LimitBudget; categoryIds: string[] }[] = [];
  for (const b of getLimitBudgets(existingBudgets)) {
    if (options.excludeBudgetId && b.id === options.excludeBudgetId) continue;
    const shared = limitBudgetCategoryIds(b).filter((id) => wanted.has(id));
    if (shared.length > 0) out.push({ budget: b, categoryIds: shared });
  }
  return out;
}

/**
 * Стабільний рядковий ключ набору категорій ліміту (sorted join). Ключ
 * кешів/запитів проактивних порад: зміна складу комбо → інший ключ →
 * свіжа порада, без ручної інвалідації.
 */
export function limitBudgetCategoryKey(
  budget: Pick<LimitBudget, "categoryId" | "categoryIds">,
): string {
  return [...limitBudgetCategoryIds(budget)].sort().join("+");
}

/** Точний збіг наборів категорій (незалежно від порядку). */
export function isSameLimitCategorySet(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) return false;
  const sortedB = [...b].sort();
  return [...a].sort().every((id, i) => id === sortedB[i]);
}

export function getLimitPeriodRange(
  budget: Pick<LimitBudget, "period" | "createdAt">,
  now: Date = new Date(),
): { startMs: number; endMs: number } {
  const period = budget.period ?? "month";
  // Верхня межа — КІНЕЦЬ поточної київської доби, а не `now`.
  //
  // AI-DANGER: ручний запис не має реального інстанта — форма штампує день
  // о 12:00 UTC (`toExpenseInstant`, `manualExpenseForm.ts`), тобто 15:00 за
  // Києвом. З межею на `now` витрата, додана сьогодні вранці, лежала В
  // МАЙБУТНЬОМУ відносно вікна і випадала з власного ліміту до 15:00 —
  // бюджет показував нуль там, де людина щойно записала витрату
  // (знахідка суміжного фіксу до F-19, браузерний QA 2026-08-24).
  // Кінець доби лишає в силі початковий намір «не рахувати майбутнє»:
  // записи завтрашнім і пізнішим днем так само за межею.
  const endMs = kyivDayEndMs(toKyivISODate(now));
  if (period === "week") {
    return { startMs: kyivMondayStartMs(now), endMs };
  }
  if (period === "one_time") {
    // Початок вікна - точний `createdAt`: «витрати рахуються від створення».
    // Запис-плейсхолдер дня (12:00:00 UTC, див. `isDayPlaceholderMs`) має
    // не справжній час, тож його, датований днем створення, але внесений
    // заднім числом, `filterTransactionsForLimitPeriod` включає окремо за
    // київським днем.
    const parsed = budget.createdAt ? Date.parse(budget.createdAt) : NaN;
    return {
      startMs: Number.isFinite(parsed)
        ? parsed
        : kyivDayStartMs(toKyivISODate(now)),
      endMs,
    };
  }
  const monthKey = `${toKyivISODate(now).slice(0, 7)}-01`;
  return { startMs: kyivDayStartMs(monthKey), endMs };
}

/** Ручний запис штампується о 12:00:00.000 UTC свого дня: час не справжній. */
function isDayPlaceholderMs(ms: number): boolean {
  return ((ms % 86_400_000) + 86_400_000) % 86_400_000 === 43_200_000;
}

export function filterTransactionsForLimitPeriod<
  T extends { time?: number | undefined; date?: string | undefined },
>(
  transactions: readonly T[],
  budget: Pick<LimitBudget, "period" | "createdAt">,
  now: Date = new Date(),
): T[] {
  const { startMs, endMs } = getLimitPeriodRange(budget, now);
  return transactions.filter((transaction) => {
    const timeMs =
      typeof transaction.time === "number"
        ? txTimeMs(transaction.time)
        : transaction.date
          ? Date.parse(transaction.date)
          : NaN;
    if (!Number.isFinite(timeMs) || timeMs > endMs) return false;
    if (timeMs >= startMs) return true;
    // Разовий ліміт: плейсхолдер дня створення (і пізніших) не випадає з вікна.
    if (budget.period === "one_time" && isDayPlaceholderMs(timeMs)) {
      return toKyivISODate(timeMs) >= toKyivISODate(startMs);
    }
    return false;
  });
}

export function getGoalBudgets(
  budgets: readonly Budget[] | null | undefined,
): GoalBudget[] {
  return Array.isArray(budgets)
    ? budgets.filter((b): b is GoalBudget => b?.type === "goal")
    : [];
}

// Базове відношення spent/limit без округлення. Виділено окремо, щоб
// правила порогів спирались саме на «сирий» відсоток, а UI — на округлений.
function rawPct(spent: number, limit: number) {
  return limit > 0 ? (spent / limit) * 100 : 0;
}

export function calculateSafeToSpendPerDay(
  remaining: number,
  daysLeft: number,
): number {
  if (daysLeft <= 0) return 0;
  return Math.max(0, Math.floor(remaining / daysLeft));
}

// Округлення не повинно оголошувати про досягнення порога завчасно.
function roundedProgress(pctRaw: number): number {
  return pctRaw < 100 ? Math.min(99, Math.round(pctRaw)) : Math.round(pctRaw);
}

// Єдиний підпис відсотка ліміту для всіх поверхонь (Планування, Огляд, хаб):
// без стелі на 100 %, «222% використано» лишається чесним числом.
export function formatLimitUsedLabel(pctRaw: number): string {
  const pct = roundedProgress(pctRaw);
  if (pctRaw > 100 && pct === 100) return "понад 100% використано";
  return `${pct}% використано`;
}

/** Сума для звірки ліміту чи цілі з записами, з копійками для дробових сум. */
export function formatBudgetAmount(amountUah: number): string {
  const rounded = Math.round(amountUah * 100) / 100;
  const digits = Number.isInteger(rounded) ? 0 : 2;
  return `${formatNumberUk(rounded, { minimumFractionDigits: digits, maximumFractionDigits: digits })}\u202F₴`;
}

// Повний набір метрик для картки ліміт-бюджету. UI рендерить саме ці поля
// без додаткових обчислень (pctRaw → прогрес-бар, pctRounded → лейбл,
// overLimit/warnLimit → кольорова градація).
export function calculateLimitUsage(
  budget: { limit?: number | undefined },
  spentUah: number,
) {
  // Сума дробових гривень може відхилятися від межі на похибку float.
  const spent = Math.round(spentUah * 100) / 100;
  const limit = Number(budget?.limit) || 0;
  const pctRaw = rawPct(spent, limit);
  const pctRounded = roundedProgress(pctRaw);
  const signal = limit > 0 ? limitSignal(pctRaw) : "ok";
  const overLimit = signal === "over";
  const warnLimit = signal === "warn";
  return {
    spent,
    limit,
    pctRaw,
    pctRounded,
    remaining: Math.max(0, limit - spent),
    exceededBy: Math.max(0, spent - limit),
    overLimit,
    warnLimit,
  };
}

export type LimitUsage = ReturnType<typeof calculateLimitUsage>;

/**
 * З якого дня місяця прогноз за темпом показується (Р8 спеки аналітики v2):
 * на 1-2 день темп із однієї-двох витрат дає шум, а не прогноз, тож до
 * третього дня людина бачить лише денну норму.
 */
export const MIN_FORECAST_DAY = 3;

/**
 * Прогноз витрат на кінець місяця за поточним темпом: витрачено за минулі
 * дні (включно з сьогодні) / кількість цих днів × днів у місяці. Рахує з
 * точної суми, округлює лише показ. `null` до `minDay`-го дня. Одна формула
 * для картки ліміту, картки плану, хаб-попередження і `calcForecast`.
 *
 * `recordedDays` (`getRecordedDays`) менше за `daysPassed` у місяці, коли
 * людина почала вести: темп береться з днів із записами, а додається лише
 * решта місяця, бо за дні до початку витрат ми не знаємо.
 */
export function projectMonthEndSpend(
  spent: number,
  daysPassed: number,
  daysInMonth: number,
  minDay: number = MIN_FORECAST_DAY,
  recordedDays: number = daysPassed,
): number | null {
  if (recordedDays < Math.max(1, minDay) || daysInMonth <= 0) return null;
  return spent + (spent / recordedDays) * (daysInMonth - daysPassed);
}

/**
 * Скільки днів поточного місяця охоплюють записи, включно з сьогодні. Менше
 * за `daysPassed` лише тоді, коли найраніший запис усієї історії припадає на
 * цей місяць: дні до нього невідомі, а не безвитратні. Передавай історію
 * цілком, місячний зріз видав би тихий початок місяця за початок ведення.
 */
export function getRecordedDays(
  transactions: readonly {
    time?: number | undefined;
    date?: string | undefined;
  }[],
  now: Date = new Date(),
): number {
  const { monthStart, daysPassed } = getCurrentMonthContext(now);
  let firstMs = Infinity;
  for (const tx of transactions) {
    const ms =
      typeof tx.time === "number"
        ? txTimeMs(tx.time)
        : tx.date
          ? Date.parse(tx.date)
          : NaN;
    if (ms > 0 && ms < firstMs) firstMs = ms;
  }
  if (!Number.isFinite(firstMs) || firstMs < monthStart.getTime()) {
    return daysPassed;
  }
  const firstKey = toKyivISODate(firstMs);
  if (firstKey > toKyivISODate(now)) return daysPassed;
  return daysPassed - Number(firstKey.slice(8, 10)) + 1;
}

export interface LimitPace {
  /** Прогноз на кінець місяця, грн без округлення; `null` — прогнозу нема. */
  forecast: number | null;
  /** Прогноз вищий за ліміт, а факт ще ні: час попередити (Р9). */
  forecastOverLimit: boolean;
  /** Через скільки днів за поточним темпом факт перейде ліміт. */
  daysUntilOver: number | null;
}

const NO_PACE: LimitPace = {
  forecast: null,
  forecastOverLimit: false,
  daysUntilOver: null,
};

/**
 * Темп ліміту в поточному місяці. Лише для місячного періоду: тижневий і
 * разовий ліміти мають власне вікно, а спека v1 тримає місяць базою (Р3).
 */
export function calcLimitPace(
  budget: { limit?: number | undefined; period?: LimitPeriod | undefined },
  spent: number,
  now: Date = new Date(),
  recordedDays?: number,
): LimitPace {
  if ((budget?.period ?? "month") !== "month") return NO_PACE;
  const limit = Number(budget?.limit) || 0;
  const { daysPassed, daysInMonth } = getCurrentMonthContext(now);
  const paceDays = recordedDays ?? daysPassed;
  const forecast = projectMonthEndSpend(
    spent,
    daysPassed,
    daysInMonth,
    MIN_FORECAST_DAY,
    paceDays,
  );
  if (forecast === null) return NO_PACE;
  const forecastOverLimit =
    limit > 0 && spent > 0 && spent < limit && forecast > limit;
  return {
    forecast,
    forecastOverLimit,
    daysUntilOver: forecastOverLimit
      ? Math.ceil((limit - spent) / (spent / paceDays))
      : null,
  };
}

export interface LimitUsageEntry extends LimitUsage, LimitPace {
  budget: LimitBudget;
  categoryIds: string[];
  /** Набір категорій через `+`, як в id рекомендації `budget_over_<key>`. */
  key: string;
}

export interface LimitUsagesOptions {
  txCategories?: TxCategoriesLike | undefined;
  txSplits?: TxSplitsLike | undefined;
  customCategories?: readonly unknown[] | undefined;
  now?: Date | undefined;
  /**
   * Підтверджені повернення (`collectRefundCredits`): повернення у вікні
   * періоду ліміту зменшує кошик своєї категорії, не нижче нуля.
   */
  refundCredits?: readonly RefundCredit[] | undefined;
}

/**
 * Стан кожного ліміту з одного проходу: вікно періоду, кошики категорій
 * і відсоток рахуються тут і лише тут. Картка ліміту в Плануванні,
 * хаб-картка перевищення і рекомендація `budget_over_*` читають цей
 * результат, тож «162 %» і «перевищень немає» не можуть стояти поруч
 * (Р5 спеки аналітики v2). `transactions` вже без прихованих і виключених
 * зі статистики; вікно періоду накладається тут, тож передавай історію
 * цілком, а не місячний зріз (тижневий і разовий ліміт мають власне вікно).
 */
/**
 * Кредити повернень, що потрапляють у вікно періоду ліміту (те саме вікно, що
 * для витрат, Europe/Kyiv). Для розбивки по категоріях ліміту поза
 * `calcLimitBudgetSpent`.
 */
export function refundCreditsForLimitPeriod(
  credits: readonly RefundCredit[] | null | undefined,
  budget: Pick<LimitBudget, "period" | "createdAt">,
  now: Date = new Date(),
): RefundCredit[] {
  if (!credits?.length) return [];
  const inPeriod = new Set(
    filterTransactionsForLimitPeriod(
      credits.map((c) => ({ txId: c.txId, time: c.timeMs / 1000 })),
      budget,
      now,
    ).map((c) => c.txId),
  );
  return credits.filter((c) => inPeriod.has(c.txId));
}

/**
 * Витрачено по одному ліміту за його періодом (гривні, без округлення):
 * вікно періоду + кошики категорій. Одна функція для картки ліміту в
 * Плануванні, `calcLimitUsages` і push порогів (`limitPush.ts`).
 * `transactions` вже без прихованих і виключених зі статистики.
 */
export function calcLimitBudgetSpent<
  T extends SpendingTxLike & {
    time?: number | undefined;
    date?: string | undefined;
  },
>(
  budget: LimitBudget,
  transactions: readonly T[],
  opts: LimitUsagesOptions = {},
): number {
  const {
    txCategories = {},
    txSplits = {},
    customCategories = [],
    now,
    refundCredits,
  } = opts;
  const at = now ?? new Date();
  // Вікно періоду для кредитів те саме, що для витрат (Europe/Kyiv).
  const credits = refundCreditsForLimitPeriod(refundCredits, budget, at);
  return calcLimitCategorySpent(
    filterTransactionsForLimitPeriod(transactions, budget, at),
    limitBudgetCategoryIds(budget),
    txCategories,
    txSplits,
    customCategories,
    credits,
  );
}

export function calcLimitUsages<
  T extends SpendingTxLike & {
    time?: number | undefined;
    date?: string | undefined;
  },
>(
  budgets: readonly Budget[] | null | undefined,
  transactions: readonly T[],
  opts: LimitUsagesOptions = {},
): LimitUsageEntry[] {
  const at = opts.now ?? new Date();
  const recordedDays = getRecordedDays(transactions, at);
  const out: LimitUsageEntry[] = [];
  for (const budget of getLimitBudgets(budgets)) {
    const categoryIds = limitBudgetCategoryIds(budget);
    if (categoryIds.length === 0 || !(Number(budget.limit) > 0)) continue;
    const spent = calcLimitBudgetSpent(budget, transactions, {
      ...opts,
      now: at,
    });
    out.push({
      ...calculateLimitUsage(budget, spent),
      ...calcLimitPace(budget, spent, at, recordedDays),
      budget,
      categoryIds,
      key: categoryIds.join("+"),
    });
  }
  return out;
}

export interface LimitDraftPreview {
  /** Ліміт, найближчий до межі після запису чернетки. */
  usage: LimitUsageEntry;
  /** Залишок ліміту до запису, грн; відʼємний, коли його вже перевищено. */
  remainingBefore: number;
}

/**
 * Що буде з лімітом, якщо записати чернетку витрати. Рахує `calcLimitUsages`
 * двічі, з чернеткою і без неї, тож період, набір категорій і повернення
 * діють так само, як на картці ліміту. Запис із тим самим `id` (редагування)
 * з історії вилучається. `null`: жоден ліміт цю витрату не рахує. Коли її
 * рахують кілька лімітів, перемагає той, де відсоток після запису найвищий.
 */
export function previewLimitWithDraft<
  T extends SpendingTxLike & {
    id: string;
    time?: number | undefined;
    date?: string | undefined;
  },
>(
  budgets: readonly Budget[] | null | undefined,
  transactions: readonly T[],
  draft: T,
  opts: LimitUsagesOptions = {},
): LimitDraftPreview | null {
  const at = opts.now ?? new Date();
  const rest = transactions.filter((tx) => tx.id !== draft.id);
  const before = calcLimitUsages(budgets, rest, { ...opts, now: at });
  const after = calcLimitUsages(budgets, [...rest, draft], {
    ...opts,
    now: at,
  });
  let worst: LimitDraftPreview | null = null;
  after.forEach((usage, i) => {
    const prev = before[i];
    if (!prev || usage.spent <= prev.spent) return;
    if (worst && worst.usage.pctRaw >= usage.pctRaw) return;
    worst = { usage, remainingBefore: prev.limit - prev.spent };
  });
  return worst;
}

// Правило для блоку Overview «бюджети під загрозою» — саме воно визначає,
// чи показувати alert-картку. З 2026-11-18 (PR-F8) поріг той самий, що
// попередження на Плануванні й у хабі: 80%, а не окремі 60%.
export function isBudgetAlert(
  spent: number,
  limit: number,
  threshold: number = BUDGET_WARN_THRESHOLD,
) {
  const lim = Number(limit);
  return lim > 0 && spent / lim >= threshold;
}

// Правило показу проактивної поради для ліміт-бюджету: або поточні
// витрати вже на порозі попередження (≥ 80% ліміту, `LIMIT_THRESHOLDS`),
// або прогноз перевищить ліміт. Прогнозна гілка не суперечить єдиній шкалі
// (PR-F8): шкала каже про ВЖЕ витрачене, а прогноз — про темп, і порада
// саме для того, щоб встигнути до порогу. Обидва нинішні виклики на вебі
// передають `forecast = null`, тож видимо порада зараз іде лише за шкалою.
export function shouldShowProactiveAdvice(
  usage: { pctRaw?: number } | null | undefined,
  forecast: { overLimit?: boolean } | null | undefined,
) {
  const pctRaw = usage?.pctRaw ?? 0;
  const overForecast = Boolean(forecast && forecast.overLimit);
  return pctRaw >= BUDGET_WARN_THRESHOLD * 100 || overForecast;
}

export interface ForecastEntry {
  categoryId: string;
  limit: number;
  spent: number;
  overLimit?: boolean;
}

// Набір прогнозів «під ризиком» (overLimit або spent/limit ≥ threshold).
// Використовується Budgets.jsx для формування ключа кешу й масової підтяжки порад.
export function selectAtRiskForecasts(
  forecasts: readonly ForecastEntry[] | null | undefined,
  threshold: number = BUDGET_WARN_THRESHOLD,
) {
  if (!Array.isArray(forecasts)) return [];
  return forecasts.filter(
    (fc) =>
      fc?.overLimit ||
      (Number(fc?.limit) > 0 && fc.spent / fc.limit >= threshold),
  );
}

// Стабільний рядковий ключ для кешу ("YYYY-MM|catA,catB,…") або "" якщо
// під ризиком нічого немає. Детермінований — готовий як ключ useEffect.
export function buildAtRiskKey(
  forecasts: readonly ForecastEntry[] | null | undefined,
  now: Date = new Date(),
  threshold: number = BUDGET_WARN_THRESHOLD,
) {
  const atRisk = selectAtRiskForecasts(forecasts, threshold);
  if (atRisk.length === 0) return "";
  // §1.9: Kyiv civil month, not the host clock's — matches the month key
  // every other "цього місяця" aggregate in Finyk keys off.
  const monthKey = toKyivISODate(now).slice(0, 7);
  const ids = atRisk.map((fc) => fc.categoryId).sort();
  return `${monthKey}|${ids.join(",")}`;
}

/** Чи ціль перенесено в архів (`archivedAt` - непорожній рядок). */
export function isGoalArchived(goal: object | null | undefined): boolean {
  const at = (goal as { archivedAt?: unknown } | null | undefined)?.archivedAt;
  return typeof at === "string" && at !== "";
}

// Сума ручних поповнень цілі. Чиста арифметика — не знає ні про банку, ні
// про storage; викликач передає лише масив.
export function sumGoalContributions(
  contributions: readonly GoalContribution[] | null | undefined,
): number {
  if (!Array.isArray(contributions)) return 0;
  // Сума в цілих копійках: float-сума гривень (400.40 + 200.20 - 100.10)
  // давала 500.4999… і округлялась у відображенні вниз.
  const kopiykas = contributions.reduce(
    (s, c) => s + Math.round((Number(c?.amountUah) || 0) * 100),
    0,
  );
  return kopiykas / 100;
}

export interface GoalSavedInput {
  contributions?: readonly GoalContribution[] | undefined;
  /** Баланс привʼязаної банки в гривнях (UAH), вже сконвертований з копійок. */
  linkedJarBalanceUah?: number | undefined;
}

// Прогрес цілі накопичення (design decision #1, goal-progress-auto-sync):
// прогрес = баланс привʼязаної банки (якщо є) + сума ручних поповнень.
// Обидва джерела співіснують — банка тягнеться з mono, поповнення додаються
// поверх (готівка/інші джерела).
export function calculateGoalSavedAmount(goal: GoalSavedInput): number {
  const fromJar = Number(goal.linkedJarBalanceUah) || 0;
  const fromContributions = sumGoalContributions(goal.contributions);
  return (
    (Math.round(fromJar * 100) + Math.round(fromContributions * 100)) / 100
  );
}

// Міграція без втрат (design decision #4): наявний `savedAmount > 0`
// конвертується в перший запис логу поповнень один раз. Ідемпотентна —
// ціль з уже непорожнім `contributions` повертається без змін, тож повторний
// виклик на кожному читанні бюджетів безпечний.
export function migrateGoalSavedAmountToContribution(
  goal: GoalBudget,
  migrationDate: string,
): GoalBudget {
  if (Array.isArray(goal.contributions) && goal.contributions.length > 0) {
    return goal;
  }
  if (!goal.savedAmount || goal.savedAmount <= 0) {
    return { ...goal, contributions: goal.contributions ?? [] };
  }
  return {
    ...goal,
    contributions: [
      {
        id: `mig_${goal.id}`,
        amountUah: goal.savedAmount,
        date: migrationDate,
        note: "Початковий залишок",
      },
    ],
  };
}

export interface GoalInput {
  targetAmount?: number | string | undefined;
  savedAmount?: number | string | undefined;
  targetDate?: string | null | undefined;
}

// Прогрес цілі накопичення. UI лише форматує повернені числа —
// вся арифметика лишається тут.
export function calculateGoalProgress(
  goal: GoalInput | null | undefined,
  now: Date = new Date(),
) {
  const target = Number(goal?.targetAmount) || 0;
  const saved = Number(goal?.savedAmount) || 0;
  const pct =
    target > 0 ? Math.min(100, roundedProgress((saved / target) * 100)) : 0;
  // Нечитана дата -> null (не NaN: картка читала б це як «Термін минув»);
  // `|| 0` прибирає -0 у день дедлайну.
  const targetRaw = goal?.targetDate ? String(goal.targetDate) : null;
  const targetKey =
    targetRaw === null
      ? null
      : /^\d{4}-\d{2}-\d{2}$/.test(targetRaw)
        ? targetRaw
        : Number.isFinite(Date.parse(targetRaw))
          ? toKyivISODate(Date.parse(targetRaw))
          : null;
  // Календарні київські дні (не різниця інстантів: дедлайн - UTC-північ, а
  // доба переходу DST має 23/25 год).
  const rawDays = targetKey
    ? Math.round(
        (kyivDayStartMs(targetKey) - kyivDayStartMs(toKyivISODate(now))) /
          86400000,
      )
    : null;
  const daysLeft =
    rawDays === null || !Number.isFinite(rawDays) ? null : rawDays || 0;
  const monthly = calcMonthlyNeeded(target, saved, goal?.targetDate, now);
  return { saved, pct, daysLeft, monthly };
}

// Готовий лейбл для підпису цілі. Виділяємо його сюди, щоб компонент
// GoalBudgetCard залишався суто презентаційним.
export function getGoalMonthlyLabel(
  progress:
    | {
        monthly?: {
          isAchieved?: boolean;
          isOverdue?: boolean;
          monthlyNeeded?: number | null;
        };
      }
    | null
    | undefined,
) {
  if (!progress) return null;
  const { monthly } = progress;
  if (monthly?.isAchieved) return "Ціль досягнута";
  if (monthly?.isOverdue) return "Термін минув";
  if (monthly?.monthlyNeeded != null) {
    return `Потрібно відкладати: ${formatNumberUk(monthly.monthlyNeeded)} ₴/міс.`;
  }
  return null;
}

// Контекст поточного календарного місяця — дати, в межах яких живуть
// усі сумарні метрики Budgets/Overview. `daysLeft` не включає сьогодні,
// `daysPassed` включає.
export function getCurrentMonthContext(now: Date = new Date()) {
  // Anchor the month window to Europe/Kyiv (domain invariant) rather than
  // host-local Date getters, so daysPassed/daysLeft don't drift off-by-one on
  // a non-Kyiv device. `toKyivISODate` returns the Kyiv civil date as
  // `YYYY-MM-DD`; `month` is 1-based here.
  const [year = 1970, month = 1, day = 1] = toKyivISODate(now)
    .split("-")
    .map(Number);
  // §1.10: a host-local `new Date(year, month-1, 1)` here is the same class
  // of drift as `calcForecast`'s month window — the Kyiv civil year/month
  // above deserve a Kyiv-local midnight instant, not a host-local one.
  const monthKey = `${year}-${String(month).padStart(2, "0")}-01`;
  const monthStart = new Date(kyivDayStartMs(monthKey));
  const daysInMonth = new Date(year, month, 0).getDate();
  const daysPassed = day;
  const daysLeft = daysInMonth - daysPassed;
  return { monthStart, daysInMonth, daysPassed, daysLeft };
}

// Сума витрат (в грошових одиницях, не копійках) за заданим списком
// транзакцій з урахуванням сплітів. Використовуємо як у Budgets.jsx,
// так і у `getMonthBudgetSummary`.
export function calculateTotalExpenseFact(
  transactions: readonly Transaction[] | null | undefined,
  txSplits: TxSplitsMap = {},
) {
  if (!Array.isArray(transactions)) return 0;
  return Math.round(
    transactions
      .filter((t) => t && t.amount < 0)
      .reduce((s, t) => s + getTxStatAmount(t, txSplits), 0),
  );
}

// Зведення по місячному плану для блоку «Фінплан на місяць».
// Обчислює залишок / % виконання плану / «безпечно на день» в одному місці.
// AI-NOTE: `safePerDay` і `daysLeft` тут — стара формула (без регулярних
// потоків, дні без сьогодні), її ще читає лише заморожений mobile. Денна
// норма модуля одна: `calculateFinykDayPlan` (ADR-0079, рішення власника
// 2026-11-21, logic-44); веб бере і норму, і її дні звідти.
export function getMonthlyPlanUsage(
  {
    planIncome = 0,
    planExpense = 0,
    totalFact = 0,
  }: {
    planIncome?: number | string;
    planExpense?: number | string;
    totalFact?: number | string;
  } = {},
  now: Date = new Date(),
) {
  const income = Number(planIncome) || 0;
  const expense = Number(planExpense) || 0;
  const fact = Number(totalFact) || 0;
  const { daysLeft } = getCurrentMonthContext(now);
  const remaining = Math.max(0, expense - fact);
  const pctExpense =
    expense > 0 ? Math.min(100, Math.round((fact / expense) * 100)) : 0;
  const isOver = expense > 0 && fact > expense;
  const safePerDay = calculateSafeToSpendPerDay(remaining, daysLeft);
  return {
    planIncome: income,
    planExpense: expense,
    totalFact: fact,
    remaining,
    pctExpense,
    isOver,
    safePerDay,
    daysLeft,
  };
}

// --- Валідатори форм бюджетів ----------------------------------------------
// Повертають { error, normalized }. UI лише показує error і застосовує
// normalized до setBudgets, тож уся валідація/нормалізація — тут.

export interface LimitFormInput {
  type?: "limit";
  categoryId?: string;
  categoryIds?: string[];
  limit?: number | string;
  period?: LimitPeriod;
  createdAt?: string;
  [k: string]: unknown;
}

export interface LimitFormNormalized extends LimitFormInput {
  type: "limit";
  categoryId: string;
  categoryIds: string[];
  limit: number;
  period: LimitPeriod;
}

export interface LimitFormResult {
  error: string | null;
  normalized: LimitFormNormalized | null;
}

export function validateLimitBudgetForm(
  form: LimitFormInput = {},
  existingBudgets: readonly Budget[] = [],
): LimitFormResult {
  const categoryIds = limitBudgetCategoryIds({
    categoryId: form.categoryId ?? "",
    ...(form.categoryIds ? { categoryIds: form.categoryIds } : {}),
  });
  if (categoryIds.length === 0) {
    return { error: "Оберіть категорію", normalized: null };
  }
  const limitVal = Number(form.limit);
  if (!form.limit || !Number.isFinite(limitVal) || limitVal <= 0) {
    return { error: "Вкажіть ліміт більше 0", normalized: null };
  }
  // Дублікатом вважається лише ТОЧНО такий самий набір категорій; частковий
  // перетин дозволений свідомо (окремий «Кафе» + комбо «Їжа» співіснують),
  // форма супроводжує його попередженням через `findLimitCategoryOverlaps`.
  const dup = (existingBudgets || []).some(
    (b) =>
      b?.type === "limit" &&
      isSameLimitCategorySet(limitBudgetCategoryIds(b), categoryIds),
  );
  if (dup) {
    return {
      error:
        categoryIds.length > 1
          ? "Ліміт для цього набору категорій вже існує"
          : "Ліміт для цієї категорії вже існує",
      normalized: null,
    };
  }
  return {
    error: null,
    normalized: {
      ...form,
      type: "limit" as const,
      categoryId: categoryIds[0] ?? "",
      categoryIds,
      limit: limitVal,
      period: form.period ?? "month",
    },
  };
}

export interface GoalFormInput {
  type?: "goal";
  name?: string;
  targetAmount?: number | string;
  savedAmount?: number | string;
  [k: string]: unknown;
}

export interface GoalFormNormalized extends GoalFormInput {
  type: "goal";
  targetAmount: number;
  savedAmount: number;
}

export interface GoalFormResult {
  error: string | null;
  normalized: GoalFormNormalized | null;
}

export function validateGoalBudgetForm(
  form: GoalFormInput = {},
): GoalFormResult {
  if (!form.name || !String(form.name).trim()) {
    return { error: "Вкажіть назву цілі", normalized: null };
  }
  const targetVal = Number(form.targetAmount);
  if (!form.targetAmount || !Number.isFinite(targetVal) || targetVal <= 0) {
    return { error: "Вкажіть суму цілі більше 0", normalized: null };
  }
  const savedVal = Number(form.savedAmount ?? 0);
  if (!Number.isFinite(savedVal)) {
    return { error: "Вкажіть коректну відкладену суму", normalized: null };
  }
  if (savedVal < 0) {
    return {
      error: "Відкладена сума не може бути відʼємною",
      normalized: null,
    };
  }
  return {
    error: null,
    normalized: {
      ...form,
      type: "goal" as const,
      targetAmount: targetVal,
      savedAmount: savedVal,
    },
  };
}
