// Rule: прогрес фінансових цілей — повідомляємо коли до фінішу лишилось
// 20%. Працює з budget.type === "goal", порівнюючи saved/targetAmount.

import type { Rec, Rule } from "../types.js";
import type { FinanceContext } from "../financeContext.js";
import { formatNumberUk } from "@sergeant/shared";
import {
  isGoalArchived,
  sumGoalContributions,
} from "@sergeant/finyk-domain/domain/budget";
import type { GoalContribution } from "@sergeant/finyk-domain/domain/types";

interface Goal {
  id?: string;
  name?: string;
  type: string;
  targetAmount?: number;
  /** Залишок у старих знімках до появи журналу поповнень. */
  savedAmount?: number;
  contributions?: readonly GoalContribution[];
}

// ponytail: FinanceContext не має балансу привʼязаної банки (goal-progress-
// auto-sync), тож тут рахуємо лише ручну частину прогресу (contributions).
// Ціль з привʼязаною банкою покаже трохи занижений прогрес у цій пораді,
// доки jar-баланс не протягнуть у FinanceContext — апгрейд, коли знадобиться.
export const goalProgressRule: Rule<FinanceContext> = {
  id: "finyk.goal_progress",
  module: "finyk",
  evaluate(ctx) {
    // Архівна ціль (archivedAt) не показується в порадах як активна.
    const goals = ctx.budgets.filter(
      (b) => b.type === "goal" && !isGoalArchived(b),
    ) as Goal[];
    const recs: Rec[] = [];
    for (const g of goals) {
      const target = Number(g.targetAmount);
      if (!Number.isFinite(target) || target <= 0) continue;
      const saved =
        Array.isArray(g.contributions) && g.contributions.length > 0
          ? sumGoalContributions(g.contributions)
          : Number(g.savedAmount);
      if (!Number.isFinite(saved) || saved <= 0) continue;
      const p = saved / target;
      if (p < 0.8 || p >= 1) continue;
      const remaining = target - saved;
      recs.push({
        id: `goal_almost_${g.id || g.name || "unnamed"}`,
        module: "finyk" as const,
        priority: 65,
        icon: "target",
        title: `Ціль «${g.name ?? ""}» майже досягнута`,
        body: `Залишилось ${formatNumberUk(Math.round(remaining))} ₴ (${Math.round(p * 100)}%)`,
        action: "finyk",
      });
    }
    return recs;
  },
};
