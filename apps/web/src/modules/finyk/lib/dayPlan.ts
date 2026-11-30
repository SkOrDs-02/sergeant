import { calculateFinykDayPlan } from "@sergeant/finyk-domain/domain/dayPlan";
import { summarizeFlowsUahMinor } from "@sergeant/finyk-domain/domain/flowSchedule";
import type { FxRates } from "@sergeant/finyk-domain/domain/subscriptionUtils";
import { calcFinykSpendingTotal } from "@sergeant/finyk-domain/lib/spending";
import type { RefundCredit } from "@sergeant/finyk-domain/lib/refundCredits";
import type { TxSplitsMap } from "@sergeant/finyk-domain/domain/types";
import { getKyivDateParts, getKyivDayKey } from "@shared/lib/time/kyivTime";
import {
  getFlowSchedule,
  selectPlannedOutflows,
  type UseFlowScheduleParams,
} from "./flowSchedule";
import { filterToKyivMonth, txEpochMs } from "./monthWindow";

type DayPlanInput = Pick<
  UseFlowScheduleParams,
  "subscriptions" | "manualDebts" | "receivables"
> & {
  transactions: readonly UseFlowScheduleParams["transactions"][number][];
  planExpense: number;
  excludedTxIds?: Set<string> | string[];
  txSplits?: TxSplitsMap;
  /** Ефективна мапа категорій і власні категорії: кредит знаходить свою категорію. */
  txCategories?: Record<string, string | undefined> | undefined;
  customCategories?: readonly unknown[] | undefined;
  nowMs: number;
  /**
   * Курси до гривні для валютних підписок (OD-29-5, рішення власника
   * 2026-11-29). Без курсу потрібної валюти така підписка поза нормою, а
   * результат каже про це в `unconvertedSubscriptions`.
   */
  fxRates?: FxRates | null | undefined;
  /** Підтверджені повернення: зменшують витрати місяця повернення. */
  refundCredits?: readonly RefundCredit[] | undefined;
  /** The subscription/debt picker may hold more history than the month list. */
  scheduleTransactions?:
    readonly UseFlowScheduleParams["transactions"][number][] | undefined;
};

/** One data selector for Finyk's day allowance, the Hub snapshot and Planning.
 * Legacy storage values in UAH are converted at this boundary; the canonical
 * financial calculation uses minor units and never rounds or clamps a deficit.
 */
export function getFinykDayPlan({
  transactions,
  scheduleTransactions = transactions,
  subscriptions,
  manualDebts,
  receivables,
  planExpense,
  excludedTxIds = [],
  txSplits = {},
  txCategories,
  customCategories,
  nowMs,
  fxRates,
  refundCredits,
}: DayPlanInput) {
  const parts = getKyivDateParts(nowMs);
  const dayKey = getKyivDayKey(nowMs);
  const monthTx = filterToKyivMonth(transactions, dayKey.slice(0, 7));
  // Норма береться на початок дня й не рухається протягом доби (ADR-0079),
  // тож витрати ДО сьогодні рахуються окремо від сьогоднішніх і повернення
  // ділиться так само: повернення сьогодні зменшує лише сьогоднішній факт
  // (не нижче нуля), а не минулі дні. Місяць - київський.
  const monthKey = dayKey.slice(0, 7);
  const isToday = (tx: (typeof monthTx)[number]) => {
    const ms = txEpochMs(tx);
    return ms != null && getKyivDayKey(ms) === dayKey;
  };
  const monthCredits = (refundCredits ?? []).filter(
    (c) => getKyivDayKey(c.timeMs).slice(0, 7) === monthKey,
  );
  const todaySpent = calcFinykSpendingTotal(monthTx.filter(isToday), {
    excludedTxIds,
    txSplits,
    txCategories,
    customCategories,
    refundCredits: monthCredits.filter(
      (c) => getKyivDayKey(c.timeMs) === dayKey,
    ),
  });
  const spentBeforeToday = calcFinykSpendingTotal(
    monthTx.filter((tx) => !isToday(tx)),
    {
      excludedTxIds,
      txSplits,
      txCategories,
      customCategories,
      refundCredits: monthCredits.filter(
        (c) => getKyivDayKey(c.timeMs) < dayKey,
      ),
    },
  );
  const flows = getFlowSchedule({
    subscriptions,
    manualDebts,
    receivables,
    transactions: [...scheduleTransactions],
    kyivYear: parts.year,
    kyivMonth: parts.month - 1,
    kyivDay: parts.day,
    fxRates,
  });
  const monthEnd = new Date(parts.year, parts.month, 0);
  const inMonth = (f: { dueDate: Date }) => f.dueDate <= monthEnd;
  // Гривневі потоки як є, валютні підписки за курсом (`amountUahMinor`);
  // валютна підписка без курсу в суму не входить, а лічильник нижче каже UI.
  const outflows = summarizeFlowsUahMinor(
    selectPlannedOutflows(flows).filter(inMonth),
  );
  const outflowsMinor = outflows.totalMinor;
  const inflowsMinor = summarizeFlowsUahMinor(
    flows.debtInFlows.filter(
      (f) => f.sign === "+" && f.daysLeft >= 0 && inMonth(f),
    ),
  ).totalMinor;
  const daysInMonth = new Date(
    Date.UTC(parts.year, parts.month, 0),
  ).getUTCDate();
  // Знаменник ADR-0079: сьогодні входить у решту днів. Повертаємо його
  // разом із нормою, щоб підпис «· N дн.» у Плануванні рахував ті самі
  // дні, на які поділено план (logic-44: було «29 дн.» при діленні на 30).
  const remainingDays = daysInMonth - parts.day + 1;
  const dayPlanMinor = calculateFinykDayPlan({
    planExpenseMinor: Math.round(planExpense * 100),
    spentBeforeTodayMinor: Math.round(spentBeforeToday * 100),
    recurringOutMinor: outflowsMinor,
    recurringInMinor: inflowsMinor,
    remainingDays,
  });
  return {
    dayPlan: dayPlanMinor === null ? null : dayPlanMinor / 100,
    todaySpent,
    remainingDays,
    /** Валютні підписки місяця, яким бракує курсу: поза нормою. */
    unconvertedSubscriptions: outflows.unconverted.length,
  };
}
