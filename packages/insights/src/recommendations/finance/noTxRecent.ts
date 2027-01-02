// Rule: користувач має історію витрат, але давно нічого не логав. Треба
// нагадати зафіксувати свіжі витрати, щоб картина місяця не рвалась.
//
// Тригер:
//   • ≥5 записів expense за весь час (tx + manual) — щоб не шуміти у нових
//     юзерів, для яких є свої onboarding-правила;
//   • від останнього запису минуло ≥3 дні.
//
// CTA: `pwaAction: "add_expense"` — відкриває manual-expense-sheet у
// Фініку, не просто модуль.

import type { Rule } from "../types.js";
import {
  financeExcludedTxIds,
  isManualExpenseExcluded,
  txTimeMs,
  type FinanceContext,
} from "../financeContext.js";
import { pluralDays } from "@sergeant/shared";

const MIN_HISTORY = 5;
const MIN_DAYS_SILENT = 3;

export const noTxRecentRule: Rule<FinanceContext> = {
  id: "finyk.no_tx_recent",
  module: "finyk",
  evaluate(ctx) {
    const now = ctx.now.getTime();
    const excluded = financeExcludedTxIds(ctx);
    let count = 0;
    let latest = -Infinity;
    const recordTime = (time: number) => {
      if (Number.isFinite(time) && time <= now) {
        count += 1;
        latest = Math.max(latest, time);
      }
    };
    for (const tx of ctx.transactions) {
      if (tx.amount < 0 && !excluded.has(tx.id)) recordTime(txTimeMs(tx));
    }
    for (const me of ctx.manualExpenses) {
      if (!isManualExpenseExcluded(excluded, me)) {
        recordTime(new Date(me.date).getTime());
      }
    }
    if (count < MIN_HISTORY) return [];

    const days = Math.floor((now - latest) / 86_400_000);
    if (days < MIN_DAYS_SILENT) return [];

    return [
      {
        id: "finyk_no_tx_recent",
        module: "finyk" as const,
        priority: 68,
        icon: "pen",
        title: `${days} ${pluralDays(days)} без запису витрат`,
        body: "Зафіксуй найсвіжіші витрати, картина місяця буде точнішою.",
        action: "finyk",
        pwaAction: "add_expense",
      },
    ];
  },
};
