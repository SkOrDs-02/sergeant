/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { useState } from "react";
import { dismissNudge, formatMoney, isNudgeDismissed } from "@sergeant/shared";
import { CURRENCY_SYMBOL } from "@sergeant/finyk-domain/constants";
import type { SubscriptionPriceChange } from "@sergeant/finyk-domain/domain/subscriptionUtils";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n";
import { webKVStore } from "@shared/lib/storage/storage";
import {
  formatSecondsDate,
  isPriceChangeFresh,
  priceChangeDismissKey,
} from "../lib/subscriptionDisplay";

const t = messages.finyk.subscriptionPlan;

interface SubscriptionPriceChangeNoteProps {
  subId: string;
  change: SubscriptionPriceChange | null;
  nowMs: number;
  showBalance?: boolean;
}

function fillAmount(code: number, kopecks: number): string {
  return formatMoney(kopecks / 100, {
    symbol: CURRENCY_SYMBOL[code] ?? "",
    maxFractionDigits: 2,
  }).trim();
}

/**
 * Рядок «Ціна змінилась: було …, стало …» під карткою підписки. «Зрозуміло»
 * ховає саме цю зміну (ключ: підписка плюс момент списання), наступна зміна
 * ціни покаже повідомлення знову. Прапорець живе в несинканому UI-сховищі.
 */
export function SubscriptionPriceChangeNote({
  subId,
  change,
  nowMs,
  showBalance = true,
}: SubscriptionPriceChangeNoteProps) {
  const [, bump] = useState(0);
  if (!change || !isPriceChangeFresh(change.changedAt, nowMs)) return null;
  const key = priceChangeDismissKey(subId, change.changedAt);
  if (isNudgeDismissed(webKVStore, key)) return null;

  const date = formatSecondsDate(change.changedAt);
  const text = showBalance
    ? t.priceChanged
        .replace(
          "{previous}",
          fillAmount(change.currencyCode, change.previousAmount),
        )
        .replace(
          "{current}",
          fillAmount(change.currencyCode, change.currentAmount),
        )
    : t.priceChangedHidden;

  return (
    <div
      className="mt-2 flex items-center justify-between gap-2 rounded-panel border border-warning/40 bg-panel px-3 py-2"
      role="status"
    >
      <p className="min-w-0 text-style-caption text-text">
        {text}
        {date ? ` · ${t.priceChangedDate.replace("{date}", date)}` : ""}
      </p>
      <Button
        size="sm"
        variant="ghost"
        className="shrink-0"
        onClick={() => {
          dismissNudge(webKVStore, key);
          bump((n) => n + 1);
        }}
      >
        {t.priceChangedAck}
      </Button>
    </div>
  );
}
