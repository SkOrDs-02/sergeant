/**
 * Last validated: 2026-12-25
 * Status: Active
 *
 * «Після відомих платежів» у Плані: рядок із залишком на кінець вікна й
 * аркуш, де видно кожен платіж і скільки лишиться після нього (макет
 * погоджено власником 2026-12-25). Рахує домен (`buildBalanceForecast`).
 */
import { useState } from "react";
import { cn } from "@shared/lib/ui/cn";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { Money } from "@shared/components/ui/Money";
import { Sheet } from "@shared/components/ui/Sheet";
import { finykForecastMessages as t } from "@shared/i18n/uk.finykForecast";
import { formatDateShort, formatDayMonth } from "@shared/lib/time/formatDate";
import { pluralUa } from "@sergeant/shared";
import type {
  BalanceForecast,
  BalanceForecastEntry,
} from "@sergeant/finyk-domain/domain/balanceForecast";
import { HIDDEN_AMOUNT_MASK } from "../../lib/balanceVisibility";

function Sum({
  minor,
  show,
  signed = false,
}: {
  minor: number;
  show: boolean;
  signed?: boolean;
}) {
  if (!show) return <>{HIDDEN_AMOUNT_MASK}</>;
  return (
    <Money
      amount={minor / 100}
      kopecks={minor % 100 !== 0}
      signed={signed}
      tone="inherit"
    />
  );
}

/** «4 платежі й 1 повернення боргу». */
function countCaption(entries: readonly BalanceForecastEntry[]): string {
  const back = entries.filter((e) => e.kind === "receivable").length;
  const out = entries.length - back;
  return [
    out > 0 && `${out} ${pluralUa(out, t.payments)}`,
    back > 0 && `${back} ${pluralUa(back, t.returns)}`,
  ]
    .filter(Boolean)
    .join(t.and);
}

const negativeTone = "text-danger-strong dark:text-danger";

export function BalanceForecastRow({
  forecast,
  showBalance,
  onAddPayment,
}: {
  forecast: BalanceForecast;
  showBalance: boolean;
  onAddPayment: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { entries, startMinor, endMinor, endDate, skipped } = forecast;
  const endLabel = formatDayMonth(endDate);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-[60px] w-full items-center gap-3 border-t border-line py-1.5 text-left focus-ring"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-style-body font-semibold text-text">
            {t.title}
          </span>
          <span className="block text-style-caption text-muted">
            {entries.length > 0 ? countCaption(entries) : t.noAmounts}
          </span>
        </span>
        {entries.length > 0 && (
          <span
            className={cn(
              "shrink-0 text-style-body font-semibold tabular-nums",
              showBalance && endMinor < 0 ? negativeTone : "text-text",
            )}
          >
            <Sum minor={endMinor} show={showBalance} />
          </span>
        )}
        <Icon
          name="chevron-right"
          size="sm"
          aria-hidden
          className="text-muted"
        />
      </button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={t.title}
        footer={
          <Button
            type="button"
            variant="outline"
            size="md"
            className="w-full"
            onClick={() => {
              setOpen(false);
              onAddPayment();
            }}
          >
            {t.addPayment}
          </Button>
        }
      >
        <p className="flex items-baseline justify-between gap-3 border-b border-text pb-3 text-style-body text-text">
          <span>{t.now}</span>
          <span className="text-style-title font-semibold tabular-nums">
            <Sum minor={startMinor} show={showBalance} />
          </span>
        </p>
        <ul>
          {entries.map((e) => (
            <li key={e.id} className="flex gap-3 border-b border-line py-3">
              <span className="w-14 shrink-0 text-style-caption leading-6 text-muted">
                {formatDateShort(e.dueDate)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-style-body font-semibold text-text wrap-break-word">
                  {e.name ?? t.unnamed[e.kind]}
                </span>
                {e.kind !== "subscription" && e.name && (
                  <span className="block text-style-caption text-muted">
                    {t.unnamed[e.kind]}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-right tabular-nums">
                <span
                  className={cn(
                    "block text-style-body font-semibold",
                    e.amountMinor > 0
                      ? "text-success-strong dark:text-success"
                      : "text-text",
                  )}
                >
                  <Sum minor={e.amountMinor} show={showBalance} signed />
                </span>
                <span
                  className={cn(
                    "block text-style-caption",
                    showBalance && e.balanceAfterMinor < 0
                      ? negativeTone
                      : "text-muted",
                  )}
                >
                  {t.left}{" "}
                  <Sum minor={e.balanceAfterMinor} show={showBalance} />
                </span>
              </span>
            </li>
          ))}
        </ul>
        {entries.length > 0 && (
          <p className="flex items-baseline justify-between gap-3 pt-4 text-style-body text-text">
            <span>{t.on.replace("{date}", endLabel)}</span>
            <span
              data-testid="forecast-end"
              className={cn(
                "text-style-headline font-semibold tabular-nums",
                showBalance && endMinor < 0 && negativeTone,
              )}
            >
              <Sum minor={endMinor} show={showBalance} />
            </span>
          </p>
        )}
        <p className="mt-3 text-style-caption text-muted">{t.note}</p>
        {skipped.length > 0 && (
          <p className="mt-2 text-style-caption text-muted">
            {t.skipped}{" "}
            {skipped
              .map(
                (s) =>
                  `${s.name ?? t.unnamed.subscription} (${t.reason[s.reason]})`,
              )
              .join(", ")}
          </p>
        )}
      </Sheet>
    </>
  );
}
