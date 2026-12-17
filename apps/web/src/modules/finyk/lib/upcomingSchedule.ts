/**
 * Shared helpers for Finyk's "upcoming schedule" surfaces (stats strip on
 * Активи / Планування). Centralises the maths that used to live inline in
 * `Assets.tsx` so Budgets (and any future module page) can reuse the same
 * `subsMonthly` / `nextCharge` / `urgentLiability` figures without drifting
 * from the canonical computation.
 */

import { calcDebtRemaining, calcReceivableRemaining } from "../utils";
import {
  SUBSCRIPTION_PERIOD_MONTHS,
  getSubscriptionAmountMeta,
  normalizeBillingMonth,
  normalizeSubscriptionPeriod,
} from "@sergeant/finyk-domain/domain/subscriptionUtils";
import { getKyivDateParts } from "@shared/lib/time/kyivTime";
import { getSubscriptionDueDate } from "@sergeant/finyk-domain/domain/flowSchedule";
import { pluralDays } from "@sergeant/shared";
import { formatDateShort } from "@shared/lib/time/formatDate";
import type {
  Debt as EngineDebt,
  Receivable as EngineReceivable,
  Tx as EngineTx,
} from "@sergeant/finyk-domain/domain/debtEngine";

export type UpcomingCharge = {
  label: string;
  amount: number;
  sign: "-" | "+";
  dueDate: Date;
};

export type UrgentLiability = {
  name: string;
  remaining: number;
  dueDate: Date;
};

/**
 * `transactions` is intentionally left as `unknown[]` (mutable) — both
 * `calcDebtRemaining` and `calcReceivableRemaining` take a non-readonly
 * `Tx[]` for backward-compat with legacy call sites. The runtime shape
 * is the same; the mutability opt-out lives in the engine.
 */
export type FinykScheduleInput = {
  subscriptions: readonly unknown[];
  manualDebts: readonly unknown[];
  receivables: readonly unknown[];
  transactions: unknown[];
  todayStart: Date;
};

export type FinykSchedule = {
  subsMonthly: number;
  subsCount: number;
  nextCharge: UpcomingCharge | null;
  urgentLiability: UrgentLiability | null;
};

/**
 * Audit 05 F9: parse `YYYY-MM-DD` to a local-midnight `Date`. On bad input
 * (`null`, `""`, `"not-a-date"`, `"2026-13-99"`) we now bail to "today" at
 * local midnight instead of silently constructing an `Invalid Date` that
 * propagates as `NaN` into "через NaN дн" labels. The `Number.isFinite`
 * triple-guard also blocks the prior `y!` non-null assertion path.
 */
export function parseLocalDate(isoDate: string | undefined | null): Date {
  const parts = (isoDate || "").split("-").map(Number);
  const [y, m, d] = parts;
  if (
    !Number.isFinite(y) ||
    !Number.isFinite(m) ||
    !Number.isFinite(d) ||
    (y as number) < 1970
  ) {
    // Device-local тут НАВМИСНО. Щаслива гілка нижче будує дату з явних
    // компонентів (`new Date(y, m-1, d)`), тобто повертає опівніч ЗА
    // ГОДИННИКОМ ПРИСТРОЮ, і викликачі порівнюють результат саме з локальним
    // `todayStart` (`formatRelativeDue`). Київський якір у фолбеку зробив би
    // його неузгодженим із 99% шляху тієї самої функції — на невалідному вводі
    // дата стрибала б на кілька годин відносно сусідніх. Київ у цьому файлі
    // застосований там, де він і потрібен: `getNextBillingDate` рахує цикл
    // списання (у домені) за київським календарем, щоб подорож не зрушила день списання.
    // eslint-disable-next-line no-restricted-syntax -- див. коментар вище
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return today;
  }
  // `new Date` перекочує неіснуючий день («2026-13-99», 30 лютого) у
  // сусідній місяць, тож такий рядок теж іде у фолбек вище. Перевірка через
  // UTC: календар однаковий у будь-якому поясі, а годинник тут не потрібен.
  const utc = new Date(Date.UTC(y as number, (m as number) - 1, d as number));
  if (utc.getUTCMonth() !== (m as number) - 1 || utc.getUTCDate() !== d) {
    return parseLocalDate(null);
  }
  return new Date(y as number, (m as number) - 1, d as number);
}

/**
 * Цикл списання підписки живе в домені (Ф-4 (б), 2026-11-19): ту саму дату
 * читає серверний push «завтра спишеться». Тут лише реекспорт під старими
 * іменами для картки підписки, смуги статистики й тестів.
 */
export {
  getSubscriptionNextBillingDate as getNextBillingDate,
  getSubscriptionDueDate,
} from "@sergeant/finyk-domain/domain/flowSchedule";

export function formatShortDate(d: Date): string {
  return formatDateShort(d);
}

export function formatRelativeDue(dueDate: Date, todayStart: Date): string {
  const days = Math.round(
    (dueDate.getTime() - todayStart.getTime()) / 86400000,
  );
  if (days <= 0) return "сьогодні";
  if (days === 1) return "завтра";
  if (days <= 7) return `через ${days} ${pluralDays(days)}`;
  return formatShortDate(dueDate);
}

/**
 * Computes the upcoming-schedule figures from raw Finyk storage slices.
 *
 * `subsMonthly` sums only UAH subscription amounts — mixed-currency totals
 * would be misleading. An unknown account currency (`currency === ""`) is
 * not UAH either, so it stays out of the sum. Quarterly and yearly
 * subscriptions add their MONTHLY equivalent (amount / months in period),
 * while `nextCharge` keeps the full amount of the charge itself. `nextCharge` is the earliest of next subscription
 * billing, a manual debt with remaining + dueDate, or a receivable with
 * remaining + dueDate, dropping anything already in the past relative to
 * `todayStart`. `urgentLiability` is the **largest** manual debt that
 * still has a dueDate and owes something — not the soonest — because the
 * tile is meant to draw attention to the biggest time-sensitive hit, not
 * every little bill.
 */
export function computeFinykSchedule({
  subscriptions,
  manualDebts,
  receivables,
  transactions,
  todayStart,
}: FinykScheduleInput): FinykSchedule {
  type Sub = {
    id?: string;
    name?: string;
    billingDay: number | string;
    period?: unknown;
    billingMonth?: unknown;
  };
  // Narrow views over the store shapes: the engine helpers need the
  // EngineDebt / EngineReceivable fields (`id`, `amount`, optional
  // `linkedTxIds`), plus `name` / `dueDate` for the UI strip.
  type Debt = EngineDebt & { name: string; dueDate?: string };
  type Recv = EngineReceivable & { name: string; dueDate?: string };

  const subs = subscriptions as readonly Sub[];
  const debts = manualDebts as readonly Debt[];
  const recvs = receivables as readonly Recv[];
  const txs = transactions as EngineTx[];

  let subsMonthly = 0;
  const upcoming: UpcomingCharge[] = [];

  type GetSubAmountMeta = typeof getSubscriptionAmountMeta;
  for (const sub of subs) {
    const { amount, currency, lastTx } = getSubscriptionAmountMeta(
      sub as Parameters<GetSubAmountMeta>[0],
      transactions as Parameters<GetSubAmountMeta>[1],
    );
    if (!amount || currency !== "₴") continue;
    const period = normalizeSubscriptionPeriod(sub.period);
    subsMonthly += amount / SUBSCRIPTION_PERIOD_MONTHS[period];
    const dueDate = getSubscriptionDueDate(
      Number(sub.billingDay),
      todayStart,
      lastTx?.time,
      { period, billingMonth: normalizeBillingMonth(sub.billingMonth) },
    );
    upcoming.push({
      label: sub.name ?? "Підписка",
      amount,
      sign: "-",
      dueDate,
    });
  }

  for (const d of debts) {
    if (!d.dueDate) continue;
    const remaining = calcDebtRemaining(d, txs);
    if (remaining <= 0) continue;
    upcoming.push({
      label: d.name,
      amount: remaining,
      sign: "-",
      dueDate: parseLocalDate(d.dueDate),
    });
  }

  for (const r of recvs) {
    if (!r.dueDate) continue;
    const remaining = calcReceivableRemaining(r, txs);
    if (remaining <= 0) continue;
    upcoming.push({
      label: r.name,
      amount: remaining,
      sign: "+",
      dueDate: parseLocalDate(r.dueDate),
    });
  }

  upcoming.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
  const nextCharge =
    upcoming.find((it) => it.dueDate.getTime() >= todayStart.getTime()) ?? null;

  let urgentLiability: UrgentLiability | null = null;
  for (const d of debts) {
    if (!d.dueDate) continue;
    const remaining = calcDebtRemaining(d, txs);
    if (remaining <= 0) continue;
    const candidate: UrgentLiability = {
      name: d.name,
      remaining,
      dueDate: parseLocalDate(d.dueDate),
    };
    if (!urgentLiability || candidate.remaining > urgentLiability.remaining) {
      urgentLiability = candidate;
    }
  }

  return {
    subsMonthly,
    subsCount: subs.length,
    nextCharge,
    urgentLiability,
  };
}

/**
 * Lazy initialiser for a mount-time `todayStart` (midnight today). Pinning
 * the value via `useState(() => startOfToday())` keeps `useMemo` deps
 * referentially stable — date only matters for day-level comparisons, so
 * a frozen snapshot is safer than a fresh `new Date()` each render.
 */
export function startOfToday(): Date {
  // Audit 09 prefer-kyiv-time: "today" anchored to Europe/Kyiv so the
  // start-of-day comparison doesn't drift for travelling users.
  const parts = getKyivDateParts(Date.now());
  return new Date(parts.year, parts.month - 1, parts.day);
}
