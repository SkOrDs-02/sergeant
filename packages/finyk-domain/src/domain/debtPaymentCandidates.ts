/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Які операції схожі на платіж за боргом чи дебіторкою (канон
 * `docs/product/modules/finyk.md` § 4a, Журнал рішень 2026-12-28).
 *
 * Зіставлення детерміноване: імʼя з назви запису та з операції, якою борг
 * виник, плюс сума залишку. Модель не викликається: імена людей у ШІ не йдуть.
 * Функція лише ПРОПОНУЄ, привʼязує людина.
 *
 * Відрізняється від `debtAutoLink.ts`: там людина сама задала ключове слово
 * і погодилась на автоматичну привʼязку.
 */
import { foreignAccountCurrencyCode } from "../lib/foreignAccountTx.js";
import { txTimeMs } from "../lib/transactions.js";
import type { Debt, LinkedTxMeta, Receivable } from "./debtEngine.js";
import { expandLinkedKeys } from "./debtLinkKeys.js";

export type DebtKind = "debt" | "receivable";

/** Мінімальний вигляд операції: банківської або ручної. */
export interface DebtPaymentTxLike {
  id: string;
  /** Копійки зі знаком. */
  amount: number;
  time?: number | undefined;
  description?: string | null | undefined;
  comment?: unknown;
  counterName?: unknown;
}

export interface DebtPaymentCandidate<T extends DebtPaymentTxLike> {
  tx: T;
  /** Імʼя або сума вказують саме на цей запис: можна пропонувати самому. */
  likely: boolean;
}

const MIN_TOKEN_LENGTH = 3;

/** Слова банківських описів і назв боргів, які людину не називають. */
const GENERIC_WORDS: ReadonlySet<string> = new Set([
  "від",
  "кому",
  "для",
  "переказ",
  "переказу",
  "зарахування",
  "поповнення",
  "повернення",
  "повернув",
  "повернула",
  "борг",
  "боргу",
  "боржник",
  "позика",
  "позики",
  "кредит",
  "платіж",
  "картка",
  "картки",
  "картку",
  "карту",
  "рахунок",
  "гроші",
  "готівка",
  "monobank",
  "monobanku",
  "монобанк",
  "приватбанк",
  "privatbank",
]);

/**
 * Основа слова: одна кінцева голосна відпадає, тож «Саша», «Саші» й «Сашу»
 * збігаються, а «Іван» дорівнює «Івана».
 */
function stem(word: string): string {
  return word.length > MIN_TOKEN_LENGTH
    ? word.replace(/[аеиіоуюяєї]$/u, "")
    : word;
}

function personTokens(text: unknown): string[] {
  if (typeof text !== "string") return [];
  const words = text
    .toLowerCase()
    .replace(/['’‘ʼ]/gu, "")
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length >= MIN_TOKEN_LENGTH && !GENERIC_WORDS.has(w));
  return [...new Set(words.map(stem))];
}

/**
 * Ключ людини з опису операції: всі слова разом з ініціалом («саш п»), щоб
 * «Саша П.» і «Саша К.» не злились. Порожній, коли імені в описі немає.
 */
function counterpartyKey(tx: DebtPaymentTxLike): string {
  const text = typeof tx.description === "string" ? tx.description : "";
  if (personTokens(text).length === 0) return "";
  return text
    .toLowerCase()
    .replace(/['’‘ʼ]/gu, "")
    .split(/[^\p{L}]+/u)
    .filter((w) => w !== "" && !GENERIC_WORDS.has(w))
    .map(stem)
    .sort()
    .join(" ");
}

export interface DebtPaymentCandidatesInput<T extends DebtPaymentTxLike> {
  kind: DebtKind;
  item: Pick<Debt | Receivable, "name" | "linkedTxIds"> & {
    txLinks?: Record<string, LinkedTxMeta> | undefined;
    autoLinkDismissedTxIds?: string[] | undefined;
  };
  /** Залишок у гривнях. */
  remaining: number;
  transactions: readonly T[];
  /** Операції, привʼязані до будь-якого боргу чи дебіторки. */
  linkedTxIds: readonly string[];
}

/**
 * Операції, які можуть бути платежем: потрібний знак, ще ніде не привʼязані,
 * не старші за операцію, якою борг виник (коли вона серед `transactions`).
 * Спершу ймовірні, далі найновіші.
 *
 * Ймовірна, якщо виконано одне з:
 *  - той самий контрагент, що в операції виникнення;
 *  - в описі є всі слова назви, і їх щонайменше два («Саша Предущенко»);
 *  - є хоч одне слово назви, і сума дорівнює залишку. Самого «Саша» замало:
 *    Саш буває кілька.
 */
export function findDebtPaymentCandidates<T extends DebtPaymentTxLike>({
  kind,
  item,
  remaining,
  transactions,
  linkedTxIds,
}: DebtPaymentCandidatesInput<T>): DebtPaymentCandidate<T>[] {
  const linked = expandLinkedKeys(linkedTxIds);
  const own = expandLinkedKeys(item.linkedTxIds);
  const dismissed = expandLinkedKeys(item.autoLinkDismissedTxIds);
  const sign = kind === "receivable" ? 1 : -1;

  // Операція виникнення: явна роль або, для спадкових привʼязок, знак.
  const sources = transactions.filter(
    (tx) =>
      own.has(tx.id) &&
      (item.txLinks?.[tx.id]?.role ??
        (tx.amount * sign < 0 ? "source" : "payment")) !== "payment",
  );
  const sourceKeys = new Set(sources.map(counterpartyKey).filter(Boolean));
  const sourceTimes = sources
    .map((tx) => txTimeMs(tx.time))
    .filter((ms) => ms > 0);
  const notBefore = sourceTimes.length > 0 ? Math.min(...sourceTimes) : 0;

  const nameTokens = personTokens(item.name);
  const remainingMinor = Math.round(remaining * 100);

  const out: DebtPaymentCandidate<T>[] = [];
  for (const tx of transactions) {
    if (!(tx.amount * sign > 0) || linked.has(tx.id)) continue;
    // Сума в центах: гривневої частки боргу з неї не порахувати.
    if (foreignAccountCurrencyCode(tx as never) !== null) continue;
    if (txTimeMs(tx.time) < notBefore) continue;

    const words = new Set(
      [tx.description, tx.comment, tx.counterName].flatMap(personTokens),
    );
    const matched = nameTokens.filter((t) => words.has(t)).length;
    const amountMatch =
      remainingMinor > 0 && Math.abs(Math.round(tx.amount)) === remainingMinor;
    const likely =
      !dismissed.has(tx.id) &&
      (sourceKeys.has(counterpartyKey(tx)) ||
        (matched >= 2 && matched === nameTokens.length) ||
        (matched > 0 && amountMatch));
    out.push({ tx, likely });
  }
  return out.sort(
    (a, b) =>
      Number(b.likely) - Number(a.likely) ||
      txTimeMs(b.tx.time) - txTimeMs(a.tx.time),
  );
}
