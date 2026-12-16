/**
 * Last validated: 2026-05-19
 * Status: Active
 *
 * Detection hook for the "recurring pattern without a rule" insight trigger.
 *
 * Uses the same `detectRecurring` engine that powers RecurringSuggestions.
 * Returns an Insight for the top candidate (highest confidence, then
 * largest amount). Returns null when no unmatched recurring patterns exist.
 *
 * The 28-day detection window is baked into detectRecurring's monthly
 * cadence spec (minDays: 25, maxDays: 35) + maxAgeDays: 45. No separate
 * threshold is needed here.
 */

import { useMemo } from "react";
import {
  detectRecurring,
  type RecurringCadence,
} from "@sergeant/finyk-domain/lib/recurringDetect";
import type { Insight } from "@shared/lib/insights/types";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { formatNumberUk } from "@sergeant/shared";

// Tunable — export so tests can override.
/** Minimum number of detections before the insight fires. */
export const RECURRING_MIN_OCCURRENCES = 2;

/**
 * Для частих каденцій двох операцій замало: два походи в магазин з
 * інтервалом у два тижні ще не ритм. Повторний аудит слопу 2026-12-15
 * («Знайшов повторення: Сільпо ~805 ₴ раз на два тижні» за двома чеками,
 * 5 моделей з 5). Місячна підписка з двох списань лишається сигналом.
 */
export const RECURRING_MIN_OCCURRENCES_FREQUENT = 3;

function minOccurrences(cadence: RecurringCadence): number {
  return cadence === "weekly" || cadence === "biweekly"
    ? RECURRING_MIN_OCCURRENCES_FREQUENT
    : RECURRING_MIN_OCCURRENCES;
}

/**
 * Частота словами з тієї ж каденції, що знайшов детектор. До 2026-12-14
 * рядок казав «щомісяця» для будь-якого кандидата, і щотижнева покупка
 * читалась як місячний платіж (аудит екранів з даними).
 */
const CADENCE_WORD: Record<RecurringCadence, { every: string; per: string }> = {
  weekly: { every: "щотижня", per: "тиж" },
  biweekly: { every: "раз на два тижні", per: "2 тиж" },
  monthly: { every: "щомісяця", per: "міс" },
  quarterly: { every: "раз на квартал", per: "квартал" },
  yearly: { every: "щороку", per: "рік" },
};

type SubscriptionLike = {
  id: string;
  keyword?: string | undefined;
  linkedTxId?: string | null | undefined;
  currency?: string | undefined;
};

interface UseRecurringDetectedInsightArgs {
  transactions: readonly Transaction[];
  subscriptions?: readonly SubscriptionLike[] | undefined;
  dismissedRecurring?: readonly string[] | undefined;
  excludedTxIds?: ReadonlySet<string> | readonly string[] | undefined;
}

export function useRecurringDetectedInsight({
  transactions,
  subscriptions = [],
  dismissedRecurring = [],
  excludedTxIds,
}: UseRecurringDetectedInsightArgs): Insight | null {
  return useMemo(() => {
    if (!transactions.length) return null;

    const excluded: string[] =
      excludedTxIds instanceof Set
        ? Array.from(excludedTxIds)
        : Array.isArray(excludedTxIds)
          ? [...excludedTxIds]
          : [];

    const candidates = detectRecurring(
      transactions as Parameters<typeof detectRecurring>[0],
      {
        subscriptions: subscriptions as SubscriptionLike[],
        dismissedKeys: dismissedRecurring as string[],
        excludedTxIds: excluded,
      },
    );

    // detectRecurring already sorts by confidence desc → amount desc.
    const top = candidates.find(
      (c) => c.occurrences >= minOccurrences(c.cadence),
    );
    if (!top) return null;

    const merchantName = top.displayName || top.key;
    const amountDisplay = formatNumberUk(top.avgAmount, {
      maximumFractionDigits: 0,
    });
    const symbol = top.currency === "USD" ? "$" : "₴";
    const cadence = CADENCE_WORD[top.cadence];

    return {
      id: "finyk-recurring-detected",
      module: "finyk",
      title: `Знайшов повторення: ${merchantName}`,
      subtitle: `~${amountDisplay} ${symbol} ${cadence.every}. Зробити регулярним платежем?`,
      askAiPrompt: `Схоже, зʼявився регулярний платіж "${merchantName}" ~${amountDisplay} ${symbol}/${cadence.per}. Підкажи, як його краще обліковувати і чи не дублюється він із наявними.`,
      // AI-CONTEXT: до 2026-09-13 вело на `/finyk/assets` — сторінку, де
      // підписки й «Можливі підписки» жили ДО переносу 2026-09-03
      // (`PlanningSubscriptions`, рішення власника: «Активи» — це баланс,
      // усе про майбутнє — Планування). Після переносу тап по інсайту був
      // редіректом у нікуди: на «Активах» кандидата вже не показує ніщо.
      // `?section=recurring` не просто веде на потрібну сторінку, а й
      // розкриває сам блок «Можливі підписки» — інакше юзер приїжджає на
      // згорнутий акордеон і знову не бачить, що саме знайдено.
      action: { type: "navigate", path: "/finyk/budgets?section=recurring" },
      // Stays "module" post-Phase 5e: recurring-detection prompt needs the
      // in-Finyk tx history preview to be persuasive — surfacing on Hub
      // without the merchant pattern context = weak conversion.
      showOn: "module",
    };
  }, [transactions, subscriptions, dismissedRecurring, excludedTxIds]);
}
