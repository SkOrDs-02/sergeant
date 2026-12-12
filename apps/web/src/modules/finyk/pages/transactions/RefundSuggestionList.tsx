/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Пропозиції «Схоже на повернення» над списком «Операцій» (IW1): той самий
 * патерн, що `TransferSuggestions`, картка з рядками «Так» і «Ні, не
 * пропонувати». Показує не більше {@link MAX_SHOWN} рядків: відповідь на
 * один відкриває наступний.
 */
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import { formatMoneyFromKopecks } from "@sergeant/shared";
import { refundSuggestionPairKey } from "@sergeant/finyk-domain/domain/refundMatching";
import { HIDDEN_AMOUNT_MASK } from "../../lib/balanceVisibility";
import type { RefundSuggestionView } from "../../hooks/useRefundSuggestions";

const copy = finykOpsMessages.refund;
const MAX_SHOWN = 3;

export interface RefundSuggestionListProps {
  suggestions: readonly RefundSuggestionView[];
  showBalance: boolean;
  onConfirm: (suggestion: RefundSuggestionView) => void;
  onReject: (suggestion: RefundSuggestionView) => void;
}

function merchantOf(s: RefundSuggestionView): string {
  const text = (s.original.description ?? "").trim();
  return text || copy.noMerchant;
}

export function RefundSuggestionList({
  suggestions,
  showBalance,
  onConfirm,
  onReject,
}: RefundSuggestionListProps) {
  if (suggestions.length === 0) return null;
  const shown = suggestions.slice(0, MAX_SHOWN);
  return (
    <Card
      tone="finyk"
      prominence="panel"
      className="space-y-3"
      role="region"
      aria-label={copy.listLabel}
    >
      <ul className="divide-y divide-line">
        {shown.map((s) => {
          const merchant = merchantOf(s);
          const amount = showBalance
            ? formatMoneyFromKopecks(s.amountMinor, { maxFractionDigits: 2 })
            : HIDDEN_AMOUNT_MASK;
          return (
            <li
              key={refundSuggestionPairKey(s)}
              className="py-2.5 first:pt-0 last:pb-0"
            >
              <p className="text-style-label text-text">
                {copy.question
                  .replace("{merchant}", merchant)
                  .replace("{amount}", amount)}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="solid"
                  tone="ink"
                  aria-label={copy.confirmAria
                    .replace("{merchant}", merchant)
                    .replace("{amount}", amount)}
                  onClick={() => onConfirm(s)}
                >
                  {copy.confirm}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={copy.rejectAria
                    .replace("{merchant}", merchant)
                    .replace("{amount}", amount)}
                  onClick={() => onReject(s)}
                >
                  {copy.reject}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-style-caption text-muted leading-snug">{copy.hint}</p>
      {suggestions.length > shown.length ? (
        <p className="text-style-caption text-subtle">
          {copy.shownOf
            .replace("{shown}", String(shown.length))
            .replace("{total}", String(suggestions.length))}
        </p>
      ) : null}
    </Card>
  );
}
