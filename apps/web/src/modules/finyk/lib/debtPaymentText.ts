/** Status: Active */
import { formatNumberUk } from "@sergeant/shared";
import { txTimeMs } from "@sergeant/finyk-domain/lib/transactions";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { messages } from "@shared/i18n";
import { formatDateShort, KYIV_TIME_ZONE } from "@shared/lib/time/formatDate";

export function formatRest(rest: number): string {
  const fraction = Number.isInteger(rest) ? 0 : 2;
  return `${formatNumberUk(rest, {
    minimumFractionDigits: fraction,
    maximumFractionDigits: 2,
  })} ₴`;
}

export function debtTxTitle(tx: Transaction): string {
  return tx.description?.trim() || messages.finyk.debtAssets.noDescription;
}

export function debtTxAmount(tx: Transaction): string {
  return formatRest(Math.abs(tx.amount) / 100);
}

/** День операції за Києвом, як у списку «Операцій». */
export function debtTxDay(tx: Transaction): string {
  const ms = txTimeMs(tx.time);
  return ms > 0
    ? formatDateShort(new Date(ms), { timeZone: KYIV_TIME_ZONE })
    : "";
}
