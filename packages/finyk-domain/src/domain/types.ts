/**
 * Shared domain types for the Finyk module.
 *
 * These types are intentionally loose (optional fields, string unions kept
 * open where the existing runtime accepts legacy data) so that gradual TS
 * adoption does not break existing JS callers or persisted localStorage
 * payloads.
 */

/** Канонічний тип транзакції. */
export type TransactionType = "expense" | "income" | "transfer";

/** Канонічне джерело транзакції. */
import type { RefundCredit } from "../lib/refundNet.js";

export type TransactionSource = "manual" | "mono" | "ai" | "import";

/**
 * Уніфікована модель транзакції Фініка.
 *
 * amount — у signed minor units (копійках). Окрім канонічних полів
 * лишаємо legacy-поля (time/description/mcc/_source/_accountId…),
 * щоб не ламати UI та персистовані дані.
 */
export interface Transaction {
  // Канонічні поля
  id: string;
  amount: number;
  date: string;
  categoryId: string;
  type: TransactionType;
  merchant?: string | undefined;
  note?: string | undefined;
  source: TransactionSource;

  // Legacy/back-compat
  time: number;
  description: string;
  mcc: number;
  accountId: string | null;
  manual: boolean;
  manualId?: string | undefined;
  raw?: unknown;

  _source: string;
  _accountId: string | null;
  _manual: boolean;
  _manualId?: string | undefined;
  [key: string]: unknown;
}

/** Базова категорія витрат / доходів. */
export interface Category {
  id: string;
  label: string;
  mccs?: number[] | undefined;
  keywords?: string[] | undefined;
  color?: string | undefined;
}

/**
 * Бюджет-ліміт — стеля витрат на одну категорію за місяць.
 */
export interface LimitBudget {
  id: string;
  type: "limit";
  /**
   * Legacy-поле однієї категорії. Для мульти-категорійного ліміту тримає
   * ПЕРШУ категорію з `categoryIds`, щоб старі читачі (mobile, insights,
   * старі снапшоти/бекапи) бачили валідний запис. Пиши через
   * `normalizeLimitBudget` — він тримає обидва поля синхронними.
   */
  categoryId: string;
  /**
   * Повний набір категорій ліміту (multi-category limit, 2026-08-25).
   * Legacy-записи поля не мають — `normalizeLimitBudget` добудовує його
   * як `[categoryId]` на read-time, без міграції даних.
   */
  categoryIds?: string[];
  /** Каталог, у якому створено ліміт. Відсутнє = legacy до розділення tech. */
  categoryTaxonomyVersion?: 2;
  limit: number;
  /** Calendar window used to reset/aggregate the limit. Legacy records omit it. */
  period?: "month" | "week" | "one_time";
  /** ISO instant from which a one-time limit starts accumulating expenses. */
  createdAt?: string;
  /** Необовʼязкова людино-читана назва (UI). */
  label?: string;
}

/**
 * Один запис логу поповнень цілі — ручно додана сума (готівка/інше поверх
 * привʼязаної банки). `date` — межі доби Europe/Kyiv (`YYYY-MM-DD`),
 * див. `toKyivISODate`.
 */
export interface GoalContribution {
  id: string;
  amountUah: number;
  date: string;
  note?: string | undefined;
}

/**
 * Бюджет-ціль — накопичення до `targetAmount` (з опційним дедлайном).
 * Поля віддзеркалюють те, що пише `AddBudgetForm` і читає `GoalBudgetCard`.
 *
 * Прогрес (`saved`) більше не редагується напряму — рахується як
 * `баланс привʼязаної банки (linkedJarId) + сума contributions`
 * (`calculateGoalSavedAmount` у `./budget`).
 */
export interface GoalBudget {
  id: string;
  type: "goal";
  name: string;
  emoji?: string;
  targetAmount: number;
  /**
   * @deprecated Заморожене значення на момент міграції зі старого
   * редагованого поля «Відкладено» (goal-progress-auto-sync, 2026-07).
   * Більше не пишеться/не читається з UI — прогрес рахується через
   * `contributions`/`linkedJarId`. Лишено лише для сумісності зі старими
   * снапшотами/бекапами.
   */
  savedAmount: number;
  /** Лог ручних поповнень. Мігрований `savedAmount` стає першим записом. */
  contributions: GoalContribution[];
  /** ID привʼязаної банки Monobank (`MonoJarDto.monoJarId`), якщо є. */
  linkedJarId?: string | undefined;
  targetDate?: string;
  label?: string;
  /**
   * День перенесення цілі в архів (`YYYY-MM-DD`). Поле немає = ціль активна.
   * Споживачі, що показують або пропонують цілі (чат, рекомендації), мусять
   * пропускати архівні через `isGoalArchived`.
   */
  archivedAt?: string | undefined;
}

/**
 * Конфіг одного бюджету (з finyk_budgets). Дискримінований union за `type`,
 * тож goal-поля (`targetAmount`/`savedAmount`/…) звужуються типобезпечно
 * замість читання через `(b as { … }).x` cast-и (page-audit-05 F15).
 */
export type Budget = LimitBudget | GoalBudget;

/** План місячних доходів/витрат. */
export interface MonthlyPlan {
  income?: number;
  expense?: number;
}

/** Split однієї транзакції на декілька категорій. */
export interface TxSplit {
  categoryId: string;
  amount: number;
}

export type TxSplitsMap = Record<string, TxSplit[] | undefined>;
export type TxCategoriesMap = Record<string, string | undefined>;

/** Фільтр календарного місяця: "YYYY-MM" або {year, month}. */
export type MonthFilter = string | { year: number; month: number } | null;

/** Опції для аналітичних селекторів. */
export interface SelectorOptions {
  excludedTxIds?: Set<string> | Iterable<string> | undefined;
  txSplits?: TxSplitsMap | undefined;
  txCategories?: TxCategoriesMap | undefined;
  customCategories?: Category[] | undefined;
  month?: MonthFilter | undefined;
  /**
   * Підтверджені повернення (`collectRefundCredits`): зменшують витрати
   * місяця повернення, категорію не нижче нуля. Дохід лишається без них.
   */
  refundCredits?: readonly RefundCredit[] | undefined;
  /** Те саме для ПОПЕРЕДНЬОГО періоду в двоперіодних селекторах (дельти). */
  prevRefundCredits?: readonly RefundCredit[] | undefined;
}

/**
 * Агрегат витрат/доходів за місяць — основний результат analytics-селекторів.
 */
export interface AnalyticsResult {
  /** Гривні, округлені для показу. Похідні числа рахуй з `spentMinor`. */
  spent: number;
  /** Гривні, округлені для показу. Похідні числа рахуй з `incomeMinor`. */
  income: number;
  balance: number;
  txCount: number;
  /** Публічна назва `spent` (контракт селекторів). */
  totalExpense: number;
  /** Публічна назва `income` (контракт селекторів). */
  totalIncome: number;
  /** Точна сума витрат у копійках, без округлення. */
  spentMinor: number;
  /** Точна сума надходжень у копійках, без округлення. */
  incomeMinor: number;
}

/** Дельта двох сум у копійках; `pct` лише коли попередня сума є базою. */
export interface AmountDelta {
  diffMinor: number;
  pct: number | null;
}

/** Alias: результат getMonthlySummary. */
export type MonthlySummary = AnalyticsResult;

/** Попередньо обчислений індекс витрат по категоріях. */
export interface CategorySpendIndex {
  catSpend: Record<string, number>;
  totalSpent: number;
}

/** Елемент топ-категорій / розподілу по категоріях. */
export interface TopCategory {
  categoryId: string;
  label: string;
  spent: number;
  pct: number;
  color: string;
}

/** Порівняння поточного місяця з попереднім. */
export interface TrendComparison {
  currentSpent: number;
  prevSpent: number;
  diff: number;
  /** Відсоток з точних сум, не округлений; `null` за правилом `compareAmounts`. */
  diffPct: number | null;
  currentIncome: number;
  prevIncome: number;
  incomeDiff: number;
  incomeDiffPct: number | null;
  /** 0 = попереднього місяця немає зовсім, порівнювати нема з чим. */
  prevTxCount: number;
}

/**
 * Порівняння двох календарних періодів, побудоване на одному списку
 * транзакцій: містить метрики `TrendComparison` плюс самі ярлики
 * періодів у форматі "YYYY-MM" для підписів у UI.
 */
export interface PeriodComparison extends TrendComparison {
  currentMonth: string;
  previousMonth: string;
}

/** Елемент топу мерчантів. */
export interface MerchantStat {
  /** Ключ мерчанта (`normalizeMerchantKey`), за ним зводиться дельта. */
  key: string;
  name: string;
  count: number;
  /** Гривні, округлені для показу. */
  total: number;
  /** Точна сума, копійки. */
  totalMinor: number;
  /** Дельта до минулого місяця (Р17); `null`, коли порівнювати нема з чим. */
  delta?: AmountDelta | null;
}
