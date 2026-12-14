/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Кандидати на оплату підписки: операції, які СХОЖІ на її списання, але не
 * зіставлені з нею (`keyword` / `linkedTxId`). Людина підтверджує кандидата,
 * і лише тоді він стає `linkedTxId` (спека
 * `docs/work/specs/finyk-subscription-charge-matching.md`).
 *
 * AI-CONTEXT: це НЕ фолбек зіставлення. Цикл підписки, як і раніше,
 * закриває лише `getLastTxForSubscription`. Тихий збіг за назвою закривав би
 * цикли разовими покупками («Google», «Apple»), а розклад годує денну норму,
 * хаб і push (рішення власника 2026-12-14, «на боці критика»).
 */
import { toKyivISODate } from "@sergeant/shared";
import {
  getLastTxForSubscription,
  getSubscriptionAmountMeta,
  type Subscription,
} from "./subscriptionUtils.js";

/** Скільки днів назад шукати кандидатів. */
export const SUBSCRIPTION_CANDIDATE_LOOKBACK_DAYS = 40;
/** Допуск суми від відомої суми підписки. */
const AMOUNT_TOLERANCE = 0.15;
/** Допуск дня місяця від дня списання. */
const DAY_TOLERANCE = 3;
const MAX_CANDIDATES = 3;
const MIN_TOKEN_LENGTH = 3;

export interface CandidateSubscriptionInput extends Subscription {
  name?: string | undefined;
}

export interface CandidateTxInput {
  id: string;
  amount: number;
  time?: number | undefined;
  description?: string | undefined;
  currencyCode?: number | undefined;
}

export interface SubscriptionChargeCandidate<T extends CandidateTxInput> {
  tx: T;
  score: number;
  /** Найкращий кандидат зі збігом назви і (суми або дати). */
  likely: boolean;
  /**
   * Слово, що збіглося з описом операції як є (нижній регістр). Його можна
   * запамʼятати як `keyword`: `getLastTxForSubscription` шукає саме так.
   * `null`, коли збіг був лише за сумою.
   */
  matchedToken: string | null;
}

/**
 * Слова назви підписки, придатні для пошуку в описі операції: нижній
 * регістр, без розділових знаків по краях, від 3 символів. «sh.systems»
 * лишається одним словом із крапкою, бо так його пише банк.
 */
export function subscriptionNameTokens(name: string | undefined): string[] {
  const out: string[] = [];
  for (const raw of String(name ?? "")
    .toLowerCase()
    .split(/\s+/)) {
    const t = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (t.length >= MIN_TOKEN_LENGTH && !out.includes(t)) out.push(t);
  }
  return out;
}

function kyivDayOfMonth(sec: number): number {
  return Number(toKyivISODate(sec * 1000).slice(8, 10));
}

/** Відстань між днями місяця з переходом через межу місяця. */
function dayOfMonthDistance(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, 31 - d);
}

/**
 * До трьох операцій, схожих на оплату підписки й новіших за її поточне
 * зіставлене списання. Бал: збіг ключового слова чи слова назви +2, сума в
 * межах ±15% від відомої суми +1, день у межах ±3 від дня списання +1.
 * Кандидат має бал від 2 і збіг назви або суми.
 */
export function findSubscriptionChargeCandidates<T extends CandidateTxInput>(
  sub: CandidateSubscriptionInput,
  transactions: readonly T[],
  nowMs: number,
): SubscriptionChargeCandidate<T>[] {
  const txs = transactions as T[];
  const current = getLastTxForSubscription(sub, txs);
  const afterSec = current?.time ?? -Infinity;
  const fromSec = nowMs / 1000 - SUBSCRIPTION_CANDIDATE_LOOKBACK_DAYS * 86400;
  const toSec = nowMs / 1000;

  const { amount } = getSubscriptionAmountMeta(sub, txs);
  const refMinor = amount !== null ? Math.round(amount * 100) : null;
  const billingDay = Number(sub.billingDay);
  const hasDay = Number.isInteger(billingDay) && billingDay >= 1;

  const keyword = (sub.keyword || "").trim().toLowerCase();
  const tokens = [
    ...(keyword ? [keyword] : []),
    ...subscriptionNameTokens(sub.name),
  ];

  const scored: SubscriptionChargeCandidate<T>[] = [];
  for (const tx of txs) {
    if (tx.amount >= 0 || tx.time == null) continue;
    if (tx.id === sub.linkedTxId || tx.id === current?.id) continue;
    if (tx.time <= afterSec || tx.time < fromSec || tx.time > toSec) continue;

    const desc = (tx.description || "").toLowerCase();
    const matchedToken = tokens.find((t) => desc.includes(t)) ?? null;
    const nameMatch = matchedToken !== null;
    const amountMatch =
      refMinor !== null &&
      refMinor > 0 &&
      Math.abs(Math.abs(tx.amount) - refMinor) <= refMinor * AMOUNT_TOLERANCE;
    const dateMatch =
      hasDay &&
      dayOfMonthDistance(kyivDayOfMonth(tx.time), billingDay) <= DAY_TOLERANCE;

    const score =
      (nameMatch ? 2 : 0) + (amountMatch ? 1 : 0) + (dateMatch ? 1 : 0);
    if (score < 2 || !(nameMatch || amountMatch)) continue;
    scored.push({
      tx,
      score,
      likely: nameMatch && (amountMatch || dateMatch),
      matchedToken,
    });
  }

  scored.sort(
    (a, b) => b.score - a.score || (b.tx.time ?? 0) - (a.tx.time ?? 0),
  );
  return scored.slice(0, MAX_CANDIDATES).map((c, i) => ({
    ...c,
    likely: i === 0 && c.likely,
  }));
}
