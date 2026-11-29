import { CURRENCY, CURRENCY_SYMBOL } from "../constants.js";
import { accountAmountOf } from "../lib/foreignAccountTx.js";

/** Періодичність списання підписки. Відсутнє поле = `monthly`. */
export type SubscriptionPeriod = "monthly" | "quarterly" | "yearly";

/** Скільки місяців між списаннями. */
export const SUBSCRIPTION_PERIOD_MONTHS: Readonly<
  Record<SubscriptionPeriod, number>
> = { monthly: 1, quarterly: 3, yearly: 12 };

/** Сире значення → період; усе незнайоме (і відсутнє) це `monthly`. */
export function normalizeSubscriptionPeriod(
  value: unknown,
): SubscriptionPeriod {
  return value === "quarterly" || value === "yearly" ? value : "monthly";
}

/** `1..12` або `undefined`: якір місяця для квартальних і річних. */
export function normalizeBillingMonth(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : undefined;
}

export interface Subscription {
  /** День місяця списання (для квартальних/річних разом із `billingMonth`). */
  billingDay?: number | string | undefined;
  /** Періодичність; відсутнє = `monthly` (поведінка до появи поля). */
  period?: SubscriptionPeriod | undefined;
  /**
   * Місяць (1-12) якірного списання для `quarterly` (списання в цей місяць і
   * кожні 3 після нього) та `yearly`. Без нього якір береться з місяця
   * останнього списання, а без нього теж підписка лишається місячною.
   */
  billingMonth?: number | undefined;
  linkedTxId?: string | undefined;
  keyword?: string | undefined;
  currency?: string | undefined;
  /**
   * Очікувана сума в мінорних одиницях (Р20 спеки аналітики v2): середнє
   * з історії списань, записане при підтвердженні пропозиції. Показується,
   * поки немає зіставленої транзакції.
   */
  expectedAmount?: number | undefined;
}

interface Transaction {
  id: string;
  amount: number;
  time?: number | undefined;
  description?: string | undefined;
  currencyCode?: number | undefined;
  /** Сума в валюті ОПЕРАЦІЇ (Monobank); разом з `amount` видає валюту рахунку. */
  operationAmount?: number | undefined;
  accountCurrencyCode?: unknown;
}

interface AmountMeta {
  amount: number | null;
  /** Символ валюти; порожній, коли валюта невідома (не вгадуй ₴). */
  currency: string;
  lastTx: Transaction | null;
  /**
   * ISO-4217 код валюти `amount` (лише коли є `lastTx`): `null`, коли
   * рахунок не гривневий, а код невідомий.
   */
  currencyCode?: number | null;
}

/**
 * ISO-код валюти, у якій виражено `tx.amount` (валюта РАХУНКУ, не операції);
 * `null`, коли рахунок точно не гривневий, а код невідомий (`accountAmountOf`).
 * Без `operationAmount` і `accountCurrencyCode` (ручні/старі записи) лишається
 * `currencyCode`, без нього гривня.
 */
export function txAmountCurrencyCode(tx: Transaction): number | null {
  return accountAmountOf(tx).currencyCode;
}

/**
 * Остання релевантна транзакція. `linkedTxId` задає мерчанта (якір), але
 * перемагає найновіше релевантне списання: привʼязане або за ключовим словом.
 * Без ключового слова лишається привʼязана.
 */
export function getLastTxForSubscription(
  sub: Subscription,
  transactions: Transaction[],
): Transaction | null {
  if (!transactions || !transactions.length) return null;
  const list = [...transactions].sort((a, b) => (b.time || 0) - (a.time || 0));
  let linked: Transaction | null = null;
  if (sub.linkedTxId) {
    const found = list.find((t) => t.id === sub.linkedTxId);
    if (found && found.amount < 0) linked = found;
  }
  const kw = (sub.keyword || "").trim().toLowerCase();
  const byKeyword = kw
    ? list.find(
        (t) => t.amount < 0 && (t.description || "").toLowerCase().includes(kw),
      ) || null
    : null;
  if (linked && byKeyword) {
    return (byKeyword.time || 0) > (linked.time || 0) ? byKeyword : linked;
  }
  return linked ?? byKeyword;
}

export function getSubscriptionAmountMeta(
  sub: Subscription,
  transactions: Transaction[],
): AmountMeta {
  const lastTx = getLastTxForSubscription(sub, transactions);
  if (!lastTx) {
    const expected = Number(sub.expectedAmount);
    return {
      amount: expected > 0 ? expected / 100 : null,
      currency: sub.currency === "USD" ? "$" : "₴",
      lastTx: null,
    };
  }
  const amount = Math.abs(lastTx.amount / 100);
  const code = txAmountCurrencyCode(lastTx);
  // Невідома валюта лишає символ порожнім: «9.99 ₴» для центів гірше за «9.99».
  const currency =
    code === null
      ? ""
      : code === CURRENCY.UAH
        ? "₴"
        : (CURRENCY_SYMBOL[code] ?? "");
  return { amount, currency, lastTx, currencyCode: code };
}

function matchesSubscription(sub: Subscription, tx: Transaction): boolean {
  if (tx.amount >= 0) return false;
  if (sub.linkedTxId && tx.id === sub.linkedTxId) return true;
  const kw = (sub.keyword || "").trim().toLowerCase();
  return kw !== "" && (tx.description || "").toLowerCase().includes(kw);
}

/**
 * Ланцюжок списань підписки: привʼязане (`linkedTxId`) і всі за ключовим
 * словом, від найстарішого до найновішого (за часом, потім за id). Лише
 * списання (`amount < 0`).
 */
export function getSubscriptionChargeHistory(
  sub: Subscription,
  transactions: Transaction[],
): Transaction[] {
  if (!transactions || !transactions.length) return [];
  return transactions
    .filter((t) => matchesSubscription(sub, t))
    .sort((a, b) => (a.time || 0) - (b.time || 0) || a.id.localeCompare(b.id));
}

export interface SubscriptionPriceChange {
  /** Попередня сума списання, мінорні одиниці валюти рахунку, додатна. */
  previousAmount: number;
  /** Остання сума списання, мінорні одиниці, додатна. */
  currentAmount: number;
  /** Код валюти обох сум. */
  currencyCode: number;
  /** `time` останнього списання (секунди, як `Transaction.time`). */
  changedAt: number;
}

/** Поріг зміни ціни: більше 1% відносно попереднього списання. */
export const SUBSCRIPTION_PRICE_CHANGE_THRESHOLD = 0.01;

/**
 * Підвищення (чи зниження) ціни: останнє списання ланцюжка відрізняється від
 * попереднього більш ніж на 1% в одній валюті. Невідома валюта чи різні
 * валюти дають `null` (сума не порівнянна).
 */
export function detectSubscriptionPriceChange(
  sub: Subscription,
  transactions: Transaction[],
): SubscriptionPriceChange | null {
  const history = getSubscriptionChargeHistory(sub, transactions);
  const last = history[history.length - 1];
  const prev = history[history.length - 2];
  if (!last || !prev) return null;
  const lastCode = txAmountCurrencyCode(last);
  if (lastCode === null || lastCode !== txAmountCurrencyCode(prev)) return null;
  const previousAmount = Math.abs(prev.amount);
  const currentAmount = Math.abs(last.amount);
  if (previousAmount === 0) return null;
  if (
    Math.abs(currentAmount - previousAmount) / previousAmount <=
    SUBSCRIPTION_PRICE_CHANGE_THRESHOLD
  ) {
    return null;
  }
  return {
    previousAmount,
    currentAmount,
    currencyCode: lastCode,
    changedAt: last.time || 0,
  };
}

const roundKop = (n: number) => Math.round(n * 100) / 100;

/**
 * Місячний еквівалент підписки в ГРИВНЯХ (сума / місяців у періоді);
 * `null`, коли суми немає або вона не гривнева (валюта відома не UAH чи
 * невідома).
 */
export function getSubscriptionMonthlyEquivalent(
  sub: Subscription,
  transactions: Transaction[],
): number | null {
  const meta = getSubscriptionAmountMeta(sub, transactions);
  if (meta.amount === null) return null;
  const isUah = meta.lastTx
    ? meta.currencyCode === CURRENCY.UAH
    : sub.currency !== "USD";
  if (!isUah) return null;
  const months =
    SUBSCRIPTION_PERIOD_MONTHS[normalizeSubscriptionPeriod(sub.period)];
  return roundKop(meta.amount / months);
}

export interface SubscriptionsTotals<S extends Subscription = Subscription> {
  /** Гривні на місяць (місячні еквіваленти гривневих підписок). */
  perMonth: number;
  /** Гривні на рік (`perMonth` × 12, округлено до копійки). */
  perYear: number;
  /** Підписки в іншій чи невідомій валюті: у суму не входять. */
  excluded: S[];
  /** Підписки, суму яких ще невідомо (немає списання й `expectedAmount`). */
  noAmount: S[];
}

/** Підсумок «підписки за місяць / за рік» у гривнях (для Огляду). */
export function getSubscriptionsTotals<S extends Subscription>(
  subs: readonly S[],
  transactions: Transaction[],
): SubscriptionsTotals<S> {
  let perMonth = 0;
  const excluded: S[] = [];
  const noAmount: S[] = [];
  for (const sub of subs ?? []) {
    const eq = getSubscriptionMonthlyEquivalent(sub, transactions);
    if (eq !== null) {
      perMonth += eq;
      continue;
    }
    if (getSubscriptionAmountMeta(sub, transactions).amount === null) {
      noAmount.push(sub);
    } else {
      excluded.push(sub);
    }
  }
  perMonth = roundKop(perMonth);
  return { perMonth, perYear: roundKop(perMonth * 12), excluded, noAmount };
}
