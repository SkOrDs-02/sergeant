/** Status: Active */
import { messages } from "@shared/i18n";
import { HIDDEN_AMOUNT_MASK } from "../lib/balanceVisibility";
import { formatRest } from "../lib/debtPaymentText";

/** Попередження про переплату: не блокує, лише каже. */
export function OverRestNotice({
  amount,
  remaining,
  showBalance,
}: {
  /** Гривні. */
  amount: number | null;
  remaining: number;
  showBalance: boolean;
}) {
  if (amount === null || amount <= Math.round(remaining * 100) / 100) {
    return null;
  }
  return (
    <p
      role="status"
      className="text-style-caption text-warning-strong dark:text-warning"
    >
      {messages.finyk.debtAssets.overRest.replace(
        "{rest}",
        showBalance ? formatRest(remaining) : HIDDEN_AMOUNT_MASK,
      )}
    </p>
  );
}
