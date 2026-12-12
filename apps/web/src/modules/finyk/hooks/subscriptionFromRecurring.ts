/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import type { RecurringCandidate, Subscription } from "./useStorage.types";
import { subscriptionCadencePatch } from "../lib/subscriptionDisplay";

/**
 * Запис підписки з кандидата автодетекції. Рідкий кандидат (квартал, рік)
 * несе `period` і `billingMonth`; місячний їх не пише, тож старий формат
 * запису не змінюється.
 */
export function buildSubscriptionFromRecurring(
  candidate: RecurringCandidate,
  id: string,
): Subscription {
  const sub: Subscription = {
    id,
    name: candidate.displayName || candidate.key,
    emoji: "",
    keyword: candidate.key,
    billingDay: candidate.billingDay || 1,
    currency: candidate.currency === "USD" ? "USD" : "UAH",
    ...(candidate.period
      ? subscriptionCadencePatch(candidate.period, candidate.billingMonth)
      : {}),
  };
  if (candidate.sampleTxIds && candidate.sampleTxIds[0]) {
    sub.linkedTxId = candidate.sampleTxIds[0];
  }
  // Р20: сума відома з історії одразу, а не «сума невідома» до першого
  // збігу транзакції.
  if (candidate.avgAmount && candidate.avgAmount > 0) {
    sub.expectedAmount = Math.round(candidate.avgAmount * 100);
  }
  return sub;
}
