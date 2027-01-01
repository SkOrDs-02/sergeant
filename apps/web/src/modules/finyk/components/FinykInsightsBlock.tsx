/**
 * Last validated: 2026-05-19
 * Status: Active
 *
 * Renders up to 2 active Finyk insight cards below the hero, above main
 * content. Each detection hook returns `Insight | null`; only non-null
 * results are rendered. Priority order (when >2 fire simultaneously):
 *   1. budget-overrun  — actionable today, has a budget attached
 *   2. coffee-limit    — MoM trend, may be weeks-stale otherwise
 *   3. recurring       — nice-to-have discovery
 *
 * Dismissal is handled inside <InsightCard> via useInsightDismissal, so
 * this component does not need to track it.
 *
 * Builds its own candidates from the three detection hooks directly
 * (props come from Overview, not from `useFinykInsights`'s internal
 * fetch), so it filters `showOn` locally with the same "module surface"
 * condition `useAllInsights` uses, instead of routing through that hook.
 */

import type { RefundCredit } from "@sergeant/finyk-domain/lib/refundCredits";
import { useNavigate } from "react-router-dom";
import { InsightCard } from "@shared/components/ui/InsightCard";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { useAskAiQuotaExhausted } from "@shared/lib/insights/useAskAiQuota";
import { maskAmountsInText, useBalanceHidden } from "../lib/balanceVisibility";
import { useCoffeeLimitInsight } from "../hooks/useCoffeeLimitInsight";
import { useBudgetOverrunInsight } from "../hooks/useBudgetOverrunInsight";
import { useRecurringDetectedInsight } from "../hooks/useRecurringDetectedInsight";
import type { Insight } from "@shared/lib/insights/types";
import type {
  Transaction,
  Budget,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";

/** Max number of insight cards shown simultaneously. */
const MAX_VISIBLE = 2;

interface FinykInsightsBlockProps {
  transactions: readonly Transaction[];
  /**
   * Історія для інсайту «Знайшов повторення». Окремо від `transactions`, бо
   * решті інсайтів (перевищення ліміту, кава) потрібен поточний місяць, а
   * детектору регулярних платежів — фіксоване вікно в кілька місяців.
   * Без пропа береться `transactions`.
   */
  recurringTransactions?: readonly Transaction[] | undefined;
  budgets: readonly Budget[];
  subscriptions?:
    | readonly {
        id: string;
        keyword?: string | undefined;
        linkedTxId?: string | null | undefined;
        currency?: string | undefined;
      }[]
    | undefined;
  dismissedRecurring?: readonly string[] | undefined;
  txCategories: Record<string, string | undefined>;
  txSplits: TxSplitsMap;
  customCategories?:
    readonly { id: string; label?: string | undefined }[] | undefined;
  excludedTxIds?: ReadonlySet<string> | undefined;
  /** Підтверджені повернення: ліміти й «кава» рахуються як на Плануванні. */
  refundCredits?: readonly RefundCredit[] | undefined;
}

export function FinykInsightsBlock({
  transactions,
  recurringTransactions,
  budgets,
  subscriptions = [],
  dismissedRecurring = [],
  txCategories,
  txSplits,
  customCategories = [],
  excludedTxIds,
  refundCredits,
}: FinykInsightsBlockProps) {
  const navigate = useNavigate();
  const askAiDisabled = useAskAiQuotaExhausted();
  const hidden = useBalanceHidden();

  const overrunInsight = useBudgetOverrunInsight({
    budgets,
    transactions,
    txCategories,
    txSplits,
    customCategories,
    refundCredits,
  });

  const coffeeInsight = useCoffeeLimitInsight({
    budgets,
    transactions,
    txCategories,
    txSplits,
    customCategories,
    refundCredits,
  });

  const recurringInsight = useRecurringDetectedInsight({
    transactions: recurringTransactions ?? transactions,
    subscriptions,
    dismissedRecurring,
    excludedTxIds,
  });

  // Priority order: overrun > coffee > recurring
  const candidates: Array<Insight | null> = [
    overrunInsight,
    coffeeInsight,
    recurringInsight,
  ];

  const active = candidates
    .filter((insight): insight is Insight => insight !== null)
    // Module surface: hide hub-only insights (e.g. budget-overrun, which
    // duplicates BudgetAlertsList's worst-category row on this same screen).
    .filter((insight) => insight.showOn !== "hub")
    .slice(0, MAX_VISIBLE);

  if (!active.length) return null;

  function handleActivate(insight: Insight) {
    if (insight.action.type === "navigate") {
      navigate(insight.action.path);
    } else if (insight.action.type === "callback") {
      insight.action.fn();
    }
    // open-chat type not used by finyk insights currently
  }

  return (
    <div className="space-y-1.5">
      {active.map((insight) => (
        <InsightCard
          key={insight.id}
          id={insight.id}
          title={insight.title}
          // Підзаголовки інсайтів несуть суми рядками з хуків: у режимі
          // «Приховати суми» суми маскуються, текст без сум лишається.
          subtitle={
            insight.subtitle
              ? maskAmountsInText(insight.subtitle, hidden)
              : insight.subtitle
          }
          onActivate={() => handleActivate(insight)}
          onAskAi={() =>
            emitHubBus("openChat", {
              message: maskAmountsInText(insight.askAiPrompt, hidden),
              autoSend: false,
            })
          }
          askAiDisabled={askAiDisabled}
        />
      ))}
    </div>
  );
}
