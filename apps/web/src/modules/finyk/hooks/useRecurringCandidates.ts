/**
 * Last validated: 2026-12-22
 * Status: Active
 */
import { useMemo } from "react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import {
  detectRareRecurring,
  detectRecurring,
} from "@sergeant/finyk-domain/lib/recurringDetect";

export type Cadence =
  "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly";
export type Confidence = "high" | "medium" | "low";

export type RecurringCandidate = {
  key: string;
  displayName?: string;
  cadence: Cadence;
  confidence: Confidence;
  avgAmount: number;
  currency?: string;
  occurrences: number;
  billingDay?: number;
  /** Лише для рідких кандидатів (`detectRareRecurring`): квартал чи рік. */
  period?: "quarterly" | "yearly";
  /** Київський місяць (1-12) останнього списання; лише для рідких. */
  billingMonth?: number;
  /** Очікуване наступне списання, unix-секунди. */
  nextExpectedTime?: number;
  /** Лише два списання: показуємо під розкриттям «Ще N можливих». */
  weakEvidence?: boolean;
};

type SubscriptionLite = {
  id: string;
  keyword?: string;
  [extra: string]: unknown;
};

/** Кандидати в підписки з історії: місячні й рідкі (квартал, рік). */
export function useRecurringCandidates({
  transactions,
  subscriptions,
  dismissedRecurring,
  excludedTxIds,
}: {
  transactions?: readonly Transaction[] | undefined;
  subscriptions?: readonly SubscriptionLite[] | undefined;
  dismissedRecurring?: readonly string[] | undefined;
  excludedTxIds?: ReadonlySet<string> | readonly string[] | undefined;
}): RecurringCandidate[] {
  return useMemo<RecurringCandidate[]>(() => {
    if (!transactions || !transactions.length) return [];
    const excluded: string[] =
      excludedTxIds instanceof Set
        ? Array.from(excludedTxIds)
        : Array.isArray(excludedTxIds)
          ? [...excludedTxIds]
          : [];
    const options = {
      subscriptions: (subscriptions || []) as SubscriptionLite[],
      dismissedKeys: (dismissedRecurring || []) as string[],
      excludedTxIds: excluded,
    };
    // Рідкий прохід сам пропускає мерчантів, яких уже знайшов місячний, тож
    // списки просто склеюються. Обидва проходи важкі: мемо нижче тримає їх
    // на стабільних залежностях, а не на кожному рендері.
    return [
      ...detectRecurring(transactions as Transaction[], options),
      ...detectRareRecurring(transactions as Transaction[], options),
    ] as RecurringCandidate[];
  }, [transactions, subscriptions, dismissedRecurring, excludedTxIds]);
}
