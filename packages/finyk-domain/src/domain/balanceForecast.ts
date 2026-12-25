/**
 * Last validated: 2026-12-25
 * Status: Active
 *
 * Залишок після відомих платежів: гроші на картках і готівкою мінус
 * заплановані списання та погашення боргів, плюс повернення «мені винні»
 * (макет погоджено власником 2026-12-25). Щоденні витрати сюди не входять
 * навмисно: це не прогноз витрат, а те, що людина сама додала.
 *
 * Розклад бере з `buildFinykFlowSchedule`, тож оплачений цикл підписки
 * вдруге не віднімається. «Зараз» і баланс приходять аргументами.
 */
import { toKyivISODate } from "@sergeant/shared";
import {
  buildFinykFlowSchedule,
  getSubscriptionNextBillingDate,
  type FinykFlow,
  type FinykFlowScheduleInput,
} from "./flowSchedule.js";
import { normalizeSubscriptionPeriod } from "./subscriptionUtils.js";

export const BALANCE_FORECAST_HORIZON_DAYS = 30;

const DAY_MS = 86_400_000;

export type BalanceForecastKind = "subscription" | "debt" | "receivable";

export interface BalanceForecastEntry {
  /** Унікальний у межах прогнозу: `<flowId>@<день>`. */
  id: string;
  kind: BalanceForecastKind;
  /** `null`, коли назва порожня. */
  name: string | null;
  /** Копійки гривні зі знаком: списання відʼємне. */
  amountMinor: number;
  /** Залишок одразу після цього руху, копійки. */
  balanceAfterMinor: number;
  daysLeft: number;
  /** Дата в локальних полях, як у розкладі. */
  dueDate: Date;
}

export interface BalanceForecast {
  startMinor: number;
  endMinor: number;
  /** Останній день вікна, у локальних полях. */
  endDate: Date;
  entries: BalanceForecastEntry[];
  /** Відомі рухи у вікні без гривневої суми: у залишок вони НЕ увійшли. */
  skipped: { id: string; name: string | null; reason: "amount" | "rate" }[];
}

export interface BalanceForecastInput extends FinykFlowScheduleInput {
  /** Гроші на картках і готівкою зараз, копійки гривні. */
  balanceMinor: number;
  horizonDays?: number | undefined;
}

/** Календарний зсув дати, що несе день у локальних полях. */
const addLocalDays = (d: Date, days: number): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

const utcNoon = (d: Date): Date =>
  new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12));

const daysBetween = (a: Date, b: Date): number =>
  Math.round((utcNoon(a).getTime() - utcNoon(b).getTime()) / DAY_MS);

export function buildBalanceForecast({
  balanceMinor,
  horizonDays = BALANCE_FORECAST_HORIZON_DAYS,
  ...input
}: BalanceForecastInput): BalanceForecast {
  const schedule = buildFinykFlowSchedule(input);
  const monthly = new Map(
    input.subscriptions
      .filter((s) => normalizeSubscriptionPeriod(s.period) === "monthly")
      .map((s) => [`sub-${s.id}`, Number(s.billingDay) || 1]),
  );

  const flows: { flow: FinykFlow; kind: BalanceForecastKind }[] = [
    ...schedule.subscriptionFlows.flatMap((flow) => {
      const out = [{ flow, kind: "subscription" as const }];
      const billingDay = monthly.get(flow.id);
      if (billingDay === undefined) return out;
      // Розклад знає лише найближче списання, а в коротких місяцях друге
      // теж потрапляє у вікно (1 лютого і 1 березня).
      let prev = flow;
      while (prev.daysLeft < horizonDays) {
        const dueDate = getSubscriptionNextBillingDate(
          billingDay,
          utcNoon(addLocalDays(prev.dueDate, 1)),
        );
        prev = {
          ...prev,
          dueDate,
          daysLeft: prev.daysLeft + daysBetween(dueDate, prev.dueDate),
        };
        out.push({ flow: prev, kind: "subscription" });
      }
      return out;
    }),
    ...schedule.debtOutFlows.map((flow) => ({ flow, kind: "debt" as const })),
    ...schedule.debtInFlows.map((flow) => ({
      flow,
      kind: "receivable" as const,
    })),
  ];

  const inWindow = flows
    .filter(({ flow }) => flow.daysLeft >= 0 && flow.daysLeft <= horizonDays)
    // У межах дня списання перші: залишок не має виглядати кращим, ніж буде.
    .sort(
      (a, b) =>
        a.flow.daysLeft - b.flow.daysLeft ||
        Number(a.flow.sign === "+") - Number(b.flow.sign === "+"),
    );

  const entries: BalanceForecastEntry[] = [];
  const skipped = new Map<string, BalanceForecast["skipped"][number]>();
  let balance = balanceMinor;
  for (const { flow, kind } of inWindow) {
    if (flow.amountUahMinor == null) {
      skipped.set(flow.id, {
        id: flow.id,
        name: flow.name,
        reason: flow.fxMissing ? "rate" : "amount",
      });
      continue;
    }
    const amountMinor =
      flow.sign === "+" ? flow.amountUahMinor : -flow.amountUahMinor;
    balance += amountMinor;
    entries.push({
      id: `${flow.id}@${flow.daysLeft}`,
      kind,
      name: flow.name,
      amountMinor,
      balanceAfterMinor: balance,
      daysLeft: flow.daysLeft,
      dueDate: flow.dueDate,
    });
  }

  const [y, m, d] = toKyivISODate(input.nowMs).split("-").map(Number);
  return {
    startMinor: balanceMinor,
    endMinor: balance,
    endDate: new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + horizonDays),
    entries,
    skipped: [...skipped.values()],
  };
}
