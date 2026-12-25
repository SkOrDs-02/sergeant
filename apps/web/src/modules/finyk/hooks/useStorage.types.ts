import type { ManualExpenseFx } from "@sergeant/finyk-domain/domain/manualExpenseFx";
import type {
  Debt,
  Receivable,
} from "@sergeant/finyk-domain/domain/debtEngine";
import type { TxSplit, TxSplitsMap } from "@sergeant/finyk-domain/domain/types";

// Канонічний `Budget` — дискримінований union у домені (page-audit-05 F15).
// Сторадж більше не тримає власну loose-копію з `[extra]: unknown`, щоб
// `slots.budgets` звужувався типобезпечно для domain-селекторів.
export type { Budget } from "@sergeant/finyk-domain/domain/types";

export type Subscription = {
  id: string;
  name: string;
  emoji?: string | undefined;
  keyword: string;
  billingDay: number;
  currency: string;
  linkedTxId?: string | undefined;
  /** Очікувана сума, мінорні одиниці (Р20); поки немає зіставленої транзакції. */
  expectedAmount?: number | undefined;
  [extra: string]: unknown;
};

export type RecurringCandidate = {
  key: string;
  displayName?: string;
  /** Середня сума списання з історії, у гривнях (`detectRecurring`). */
  avgAmount?: number;
  billingDay?: number;
  currency?: string;
  sampleTxIds?: string[];
  /** Рідкі регулярні платежі (`detectRareRecurring`): квартал чи рік. */
  period?: "quarterly" | "yearly";
  /** Київський місяць (1-12) останнього списання. */
  billingMonth?: number;
};

export type ManualAsset = {
  id: string;
  amount: number;
  emoji?: string;
  name?: string;
  currency?: string;
  linkedTxIds?: string[];
  [extra: string]: unknown;
};

export type ManualExpense = {
  id: string;
  date: string;
  description: string;
  amount: number;
  category: string;
  /** Відсутнє поле = `"expense"` — старі записи валідні без міграції даних. */
  kind?: "expense" | "income";
  /** `"cash"` = «Готівка на руках»; відсутнє поле = «Без рахунку». */
  account?: "cash";
  /** Валюта запису; `amount` тоді вже гривневий еквівалент. */
  fx?: ManualExpenseFx;
};

export type CustomCategory = {
  id: string;
  label: string;
  color?: string | undefined;
  icon?: string | undefined;
  parentId?: string | undefined;
  /** Відсутнє у старих записах означає категорію витрати. */
  kind?: "expense" | "income" | undefined;
};

export type TxCategoriesMap = Record<string, string | undefined>;
/** Per-transaction user note (free text). Bank facts stay immutable — this
 * is the user's own annotation, keyed by transaction id. */
export type TxNotesMap = Record<string, string | undefined>;
/** Теги операції (`finyk_tx_tags`), написання першого вжитку. */
export type TxTagsMap = Record<string, readonly string[]>;
export type MonoDebtLinkedMap = Record<string, string[]>;

export type MonthlyPlan = {
  income: string | number;
  expense: string | number;
  savings: string | number;
};

export type NetworthEntry = { month: string; networth: number };

export type NetworthSnap = { date: string | null; value: number | null };

// Re-export domain types so callers can import everything from one place.
export type { Debt, Receivable, TxSplit, TxSplitsMap };
