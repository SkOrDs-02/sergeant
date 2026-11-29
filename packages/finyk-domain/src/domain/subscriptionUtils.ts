import { CURRENCY, CURRENCY_SYMBOL } from "../constants.js";
import { foreignAccountCurrencyCode } from "../lib/foreignAccountTx.js";

interface Subscription {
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
  currency: string;
  lastTx: Transaction | null;
}

/**
 * ISO-код валюти, у якій виражено `tx.amount` (валюта РАХУНКУ, не операції).
 * Без `operationAmount` і `accountCurrencyCode` (ручні/старі записи) лишається
 * `currencyCode`. Коли суми різняться, а код валюти рахунку невідомий, сума
 * вважається гривневою (безпечний фолбек).
 */
export function txAmountCurrencyCode(tx: Transaction): number {
  if (
    typeof tx.accountCurrencyCode === "number" &&
    Number.isInteger(tx.accountCurrencyCode)
  ) {
    const foreign = foreignAccountCurrencyCode(tx);
    return foreign ? foreign : CURRENCY.UAH;
  }
  if (typeof tx.operationAmount === "number") {
    const foreign = foreignAccountCurrencyCode(tx);
    return foreign ? foreign : CURRENCY.UAH;
  }
  return tx.currencyCode ?? CURRENCY.UAH;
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
  const currency = code === CURRENCY.UAH ? "₴" : (CURRENCY_SYMBOL[code] ?? "₴");
  return { amount, currency, lastTx };
}
