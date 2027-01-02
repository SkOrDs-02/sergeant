import { CURRENCY, CURRENCY_SYMBOL } from "../constants.js";
import { accountAmountOf } from "../lib/foreignAccountTx.js";

/** Періодичність списання підписки. Відсутнє поле = `monthly`. */
export type SubscriptionPeriod = "monthly" | "quarterly" | "yearly";

/** Скільки місяців між списаннями. */
export const SUBSCRIPTION_PERIOD_MONTHS: Readonly<
  Record<SubscriptionPeriod, number>
> = { monthly: 1, quarterly: 3, yearly: 12 };

/** Максимальна календарна відстань між сусідніми датами списання. */
export const SUBSCRIPTION_MAX_CYCLE_DAYS: Readonly<
  Record<SubscriptionPeriod, number>
> = { monthly: 31, quarterly: 92, yearly: 366 };

/** Допуск для виведення місяця циклу зі списання напередодні. */
export const SUBSCRIPTION_EARLY_CHARGE_DAYS = 2;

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
   * кожні 3 після нього) та `yearly`. Без нього якір виводиться з останнього
   * списання й дня платежу, а без списання підписка рахується як місячна.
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

/**
 * Стара форма підписки, яку до 2026-12-14 писав чат (`recurring_expense`):
 * гривні в `amount` і день у `dayOfMonth` замість `expectedAmount` і
 * `billingDay`. Решта Фініка читає лише канонічні поля, тож така підписка
 * списувалась «1-го» з невідомою сумою.
 */
interface LegacySubscriptionFields {
  dayOfMonth?: unknown;
  amount?: unknown;
}

/**
 * Канонічна форма підписки при читанні: `billingDay ??= dayOfMonth`,
 * `expectedAmount ??= round(amount * 100)`. Канонічні поля, якщо вони є,
 * перемагають. Застосовується на читанні (SQLite-кеш і слот вебу, серверний
 * push), тож масового переписування записів немає; рядок, який людина
 * змінить, далі пишеться вже з канонічними полями. Повертає той самий
 * обʼєкт, коли міняти нічого.
 */
export function normalizeSubscriptionShape<S extends object>(sub: S): S {
  const legacy = sub as S & Subscription & LegacySubscriptionFields;
  const patch: Partial<Subscription> = {};
  const hasDay =
    legacy.billingDay !== undefined &&
    legacy.billingDay !== null &&
    String(legacy.billingDay).trim() !== "";
  if (!hasDay) {
    const day = Number(legacy.dayOfMonth);
    if (Number.isInteger(day) && day >= 1 && day <= 31) patch.billingDay = day;
  }
  const expected = Number(legacy.expectedAmount);
  if (!Number.isFinite(expected) || expected <= 0) {
    const minor = Math.round(Number(legacy.amount) * 100);
    if (Number.isFinite(minor) && minor > 0) patch.expectedAmount = minor;
  }
  return Object.keys(patch).length === 0 ? sub : { ...sub, ...patch };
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

function isValidSubscriptionCharge(tx: Transaction): boolean {
  return Number.isFinite(tx.amount) && tx.amount < 0;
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
    if (found && isValidSubscriptionCharge(found)) linked = found;
  }
  const kw = (sub.keyword || "").trim().toLowerCase();
  const byKeyword = kw
    ? list.find(
        (t) =>
          isValidSubscriptionCharge(t) &&
          (t.description || "").toLowerCase().includes(kw),
      ) || null
    : null;
  if (linked && byKeyword) {
    return (byKeyword.time || 0) > (linked.time || 0) ? byKeyword : linked;
  }
  return linked ?? byKeyword;
}

/** Символ валюти підписки без списань: порожня = ₴, невідома → без символу. */
function subscriptionCurrencySymbol(currency: string | undefined): string {
  const c = (currency ?? "").trim().toUpperCase();
  if (c === "" || c === "UAH") return "₴";
  if (c === "USD") return "$";
  if (c === "EUR") return "€";
  return "";
}

export function getSubscriptionAmountMeta(
  sub: Subscription,
  transactions: Transaction[],
): AmountMeta {
  const lastTx = getLastTxForSubscription(sub, transactions);
  if (!lastTx) {
    const expected = Number(sub.expectedAmount);
    return {
      amount: Number.isFinite(expected) && expected > 0 ? expected / 100 : null,
      currency: subscriptionCurrencySymbol(sub.currency),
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
  if (!isValidSubscriptionCharge(tx)) return false;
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
 * Курси до гривні: ГРИВЕНЬ за одну одиницю валюти, ключ - числовий ISO-4217
 * код (840 USD, 978 EUR). Відсутній, нульовий, відʼємний чи нескінченний курс
 * вважається «курсу немає»: валютна сума тоді в гривневі підсумки не йде.
 */
export type FxRates = Readonly<Record<number, number | undefined>>;

/** Придатний курс або `null` (немає, нуль, відʼємний, NaN, Infinity). */
export function usableFxRate(
  rates: FxRates | null | undefined,
  code: number | null | undefined,
): number | null {
  if (!rates || code === null || code === undefined) return null;
  const rate = rates[code];
  return typeof rate === "number" && Number.isFinite(rate) && rate > 0
    ? rate
    : null;
}

/** Код валюти підписки без списання з її `currency`: `USD`/`EUR`/`UAH`. */
function codeFromSubscriptionCurrency(
  currency: string | undefined,
): number | null {
  const c = (currency ?? "").trim().toUpperCase();
  if (c === "" || c === "UAH") return CURRENCY.UAH;
  if (c === "USD") return CURRENCY.USD;
  if (c === "EUR") return CURRENCY.EUR;
  return null;
}

/**
 * Числовий код валюти суми підписки: зі списання (валюта рахунку), а без
 * нього з `sub.currency`. `null`, коли валюта невідома (не вгадуй ₴).
 */
export function getSubscriptionCurrencyCode(
  sub: Subscription,
  transactions: Transaction[],
): number | null {
  const meta = getSubscriptionAmountMeta(sub, transactions);
  if (meta.lastTx) return meta.currencyCode ?? null;
  return codeFromSubscriptionCurrency(sub.currency);
}

/**
 * Сума одного списання підписки в КОПІЙКАХ гривні.
 * - гривнева сума лишається як є (`amount` × 100, округлено);
 * - валютна множиться на курс: копійки = мінорні одиниці валюти × курс;
 * - `null`, коли суми немає, валюта невідома або придатного курсу немає.
 * Округлення одне, наприкінці (`Math.round`, половина вгору): копійка
 * похибки на списання, без накопичення.
 */
export function getSubscriptionChargeUahMinor(
  sub: Subscription,
  transactions: Transaction[],
  rates?: FxRates | null,
): number | null {
  const meta = getSubscriptionAmountMeta(sub, transactions);
  if (meta.amount === null) return null;
  const code = getSubscriptionCurrencyCode(sub, transactions);
  const minor = Math.round(meta.amount * 100);
  if (code === CURRENCY.UAH) return minor;
  const rate = usableFxRate(rates, code);
  if (rate === null) return null;
  const converted = Math.round(minor * rate);
  return Number.isFinite(converted) ? converted : null;
}

/**
 * Місячний еквівалент підписки в ГРИВНЯХ (сума / місяців у періоді);
 * `null`, коли суми немає або вона не гривнева (валюта відома не UAH чи
 * невідома).
 */
export function getSubscriptionMonthlyEquivalent(
  sub: Subscription,
  transactions: Transaction[],
  rates?: FxRates | null,
): number | null {
  // Гривня - як є; валюта - за курсом, а без придатного курсу `null`
  // (рішення власника 2026-11-29, OD-29-5). Та сама арифметика, що в розкладі
  // потоків (`getSubscriptionChargeUahMinor`), тож підсумок і «Можна сьогодні»
  // не розходяться.
  const chargeMinor = getSubscriptionChargeUahMinor(sub, transactions, rates);
  if (chargeMinor === null) return null;
  // Без якірного місяця й без списань розклад (`getSubscriptionDueDate`)
  // лишає підписку місячною, тож і підсумок рахує її місячною.
  const months = subscriptionNeedsBillingMonth(sub, transactions)
    ? 1
    : SUBSCRIPTION_PERIOD_MONTHS[normalizeSubscriptionPeriod(sub.period)];
  return roundKop(chargeMinor / 100 / months);
}

/**
 * `true` для квартальної/річної підписки без `billingMonth` і без жодного
 * списання: якір невідомий, розклад і підсумки трактують її як місячну. UI
 * має попросити місяць списання.
 */
export function subscriptionNeedsBillingMonth(
  sub: Subscription,
  transactions: Transaction[],
): boolean {
  if (normalizeSubscriptionPeriod(sub.period) === "monthly") return false;
  if (normalizeBillingMonth(sub.billingMonth) !== undefined) return false;
  return getLastTxForSubscription(sub, transactions) === null;
}

export interface SubscriptionsTotals<S extends Subscription = Subscription> {
  /** Гривні на місяць (місячні еквіваленти гривневих підписок). */
  perMonth: number;
  /** Гривні на рік (`perMonth` × 12, округлено до копійки). */
  perYear: number;
  /**
   * Підписки в іншій чи невідомій валюті БЕЗ придатного курсу: у суму не
   * входять. З курсом (`rates`) валютна підписка рахується в гривні.
   */
  excluded: S[];
  /** Підписки, суму яких ще невідомо (немає списання й `expectedAmount`). */
  noAmount: S[];
  /**
   * Квартальні/річні підписки без `billingMonth` і без списань: у сумі
   * рахуються як місячні (як у розкладі); UI просить місяць списання.
   */
  needsBillingMonth: S[];
}

/** Підсумок «підписки за місяць / за рік» у гривнях (для Огляду). */
export function getSubscriptionsTotals<S extends Subscription>(
  subs: readonly S[],
  transactions: Transaction[],
  rates?: FxRates | null,
): SubscriptionsTotals<S> {
  let perMonth = 0;
  const excluded: S[] = [];
  const noAmount: S[] = [];
  const needsBillingMonth: S[] = [];
  for (const sub of subs ?? []) {
    if (subscriptionNeedsBillingMonth(sub, transactions)) {
      needsBillingMonth.push(sub);
    }
    const eq = getSubscriptionMonthlyEquivalent(sub, transactions, rates);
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
  return {
    perMonth,
    perYear: roundKop(perMonth * 12),
    excluded,
    noAmount,
    needsBillingMonth,
  };
}
