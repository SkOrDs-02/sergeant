/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Картка «Це повернення боргу «…»?» над «Операціями» і в секціях боргів на
 * Активах. Привʼязує лише після «Так» (Журнал рішень 2026-12-28).
 */
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { messages } from "@shared/i18n";
import type { DebtPaymentSuggestion } from "../hooks/useDebtPaymentSuggestions";
import { HIDDEN_AMOUNT_MASK } from "../lib/balanceVisibility";
import { debtTxAmount, debtTxDay, debtTxTitle } from "../lib/debtPaymentText";

const t = messages.finyk.debtAssets;
/** Відповідь на одну пропозицію відкриває наступну. */
const MAX_SHOWN = 3;

export function DebtPaymentSuggestions({
  suggestions,
  showBalance,
  onAccept,
  onReject,
}: {
  suggestions: readonly DebtPaymentSuggestion[];
  showBalance: boolean;
  onAccept: (s: DebtPaymentSuggestion) => void;
  onReject: (s: DebtPaymentSuggestion) => void;
}) {
  if (suggestions.length === 0) return null;
  return (
    <Card
      prominence="panel"
      className="my-3"
      role="region"
      aria-label={t.suggestionLabel}
    >
      <ul className="divide-y divide-line">
        {suggestions.slice(0, MAX_SHOWN).map((s) => {
          const question = (
            s.kind === "receivable" ? t.suggestReceipt : t.suggestPayment
          ).replace("{name}", s.item.name ?? "");
          const details = [
            debtTxTitle(s.tx),
            showBalance ? debtTxAmount(s.tx) : HIDDEN_AMOUNT_MASK,
            debtTxDay(s.tx),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={s.tx.id} className="py-2.5 first:pt-0 last:pb-0">
              <p className="text-style-label text-text">{question}</p>
              <p className="mt-0.5 text-style-caption text-muted">{details}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="solid"
                  tone="ink"
                  aria-label={`${t.suggestAccept} · ${question} · ${details}`}
                  onClick={() => onAccept(s)}
                >
                  {t.suggestAccept}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`${t.suggestReject} · ${question} · ${details}`}
                  onClick={() => onReject(s)}
                >
                  {t.suggestReject}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
