/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { useMemo } from "react";
import { formatMoney } from "@sergeant/shared";
import {
  getSubscriptionsTotals,
  type Subscription,
} from "@sergeant/finyk-domain/domain/subscriptionUtils";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { messages } from "@shared/i18n";

const t = messages.finyk.subscriptionPlan;

interface SubscriptionsTotalsLineProps {
  subscriptions: readonly Subscription[];
  transactions: readonly Transaction[];
  showBalance?: boolean;
}

/**
 * Рядок над списком підписок: «Підписки: N ₴ на місяць · M ₴ на рік». Суми в
 * цілих гривнях (регістр аналітики). Підписки в іншій чи невідомій валюті й
 * підписки без суми називаються окремо і в суму не входять.
 */
export function SubscriptionsTotalsLine({
  subscriptions,
  transactions,
  showBalance = true,
}: SubscriptionsTotalsLineProps) {
  const totals = useMemo(
    () => getSubscriptionsTotals(subscriptions, [...transactions]),
    [subscriptions, transactions],
  );
  if (subscriptions.length === 0) return null;

  const main = showBalance
    ? `${t.totalsPrefix} ${formatMoney(totals.perMonth)} ${t.totalsPerMonth} · ${formatMoney(totals.perYear)} ${t.totalsPerYear}`
    : t.totalsHidden;
  const excluded = totals.excluded.length;
  const noAmount = totals.noAmount.length;

  return (
    <div className="mb-3 space-y-1" data-testid="subscriptions-totals">
      <p className="text-style-label text-text tabular-nums">{main}</p>
      {excluded > 0 && (
        <p className="text-style-caption text-subtle">
          {excluded === 1
            ? t.excludedOne
            : t.excludedMany.replace("{count}", String(excluded))}
        </p>
      )}
      {noAmount > 0 && (
        <p className="text-style-caption text-subtle">
          {noAmount === 1
            ? t.noAmountOne
            : t.noAmountMany.replace("{count}", String(noAmount))}
        </p>
      )}
    </div>
  );
}
