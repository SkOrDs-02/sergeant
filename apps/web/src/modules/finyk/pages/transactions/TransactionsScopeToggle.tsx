/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Перемикач «Шукати в усіх місяцях» (IW1) під полем пошуку й у порожньому
 * стані пошуку, плюс один рядок про межу локальної історії банку.
 */
import { Button } from "@shared/components/ui/Button";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import { formatHistoryStart } from "../../lib/analyticsPeriodLabel";

const copy = finykOpsMessages.scope;

export interface TransactionsScopeControl {
  /** Шукаємо по всій локальній історії. */
  all: boolean;
  onChange: (all: boolean) => void;
  /** Київський день, з якого локальна історія банку; `null` без банку. */
  loadedFromDayKey: string | null;
}

export function TransactionsScopeToggle({
  scope,
}: {
  scope: TransactionsScopeControl;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        type="button"
        size="sm"
        variant={scope.all ? "solid" : "outline"}
        {...(scope.all ? { tone: "ink" as const } : {})}
        aria-pressed={scope.all}
        aria-label={copy.toggleAria}
        onClick={() => scope.onChange(!scope.all)}
      >
        {copy.toggle}
      </Button>
      {scope.all && scope.loadedFromDayKey ? (
        <span className="text-style-caption text-subtle">
          {copy.loadedFrom.replace(
            "{date}",
            formatHistoryStart(scope.loadedFromDayKey),
          )}
        </span>
      ) : null}
    </div>
  );
}
