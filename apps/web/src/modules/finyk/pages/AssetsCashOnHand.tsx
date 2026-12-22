import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Money } from "@shared/components/ui/Money";
import { Switch } from "@shared/components/ui/Switch";
import { messages } from "@shared/i18n";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import type { CashFlowOptions } from "@sergeant/finyk-domain/domain/cashOnHand";
import type { CashFlowOptionKey } from "../lib/cashFlowOptions";
import { CashAmountForm } from "../components/CashAmountForm";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";

const t = messages.finyk.cashOnHand;
const d = messages.finyk.debtAssets;
const p = finykPagesMessages.assets;

/**
 * Рядок «Готівка» в Активах (Р2.8). Без рахунку веде до початкової суми
 * (Р2.2), з рахунком до «Вказати фактичну суму» (Р2.3) і зворотного руху.
 */
export function AssetsCashOnHand({
  balanceMinor,
  onCreate,
  onSetActual,
  showBalance,
  flowOptions,
  onToggleOption,
  deposits = [],
  onIgnoreDeposit,
}: {
  /** `null`, коли рахунку ще немає. */
  balanceMinor: number | null;
  onCreate: (amountMinor: number) => void;
  onSetActual: (amountMinor: number) => void;
  showBalance: boolean;
  /** Опції зворотного руху (вимкнені за замовчуванням). */
  flowOptions?: CashFlowOptions | undefined;
  /** Перемикач опції; без нього блок опцій не показується. */
  onToggleOption?:
    ((key: CashFlowOptionKey, value: boolean) => void) | undefined;
  /** Внесення на картку для рядків журналу (коли `countDeposits` увімкнено). */
  deposits?: readonly {
    id: string;
    amountMinor: number;
    description?: string | undefined;
  }[];
  onIgnoreDeposit?: ((txId: string) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const negative = balanceMinor !== null && balanceMinor < 0;
  const [reconciling, setReconciling] = useState(false);

  return (
    <DisclosureRow
      data-testid="finyk-cash-row"
      title={balanceMinor === null ? p.cashLedger : t.title}
      caption={
        balanceMinor === null
          ? p.cashLedgerOff
          : negative
            ? d.cashNegative
            : undefined
      }
      captionTone={negative ? "warning" : "muted"}
      value={
        balanceMinor === null ? undefined : showBalance ? (
          <Money
            amount={balanceMinor / 100}
            maxFractionDigits={2}
            tone="inherit"
          />
        ) : (
          "••••"
        )
      }
      prompt={balanceMinor === null ? p.cashLedgerStart : undefined}
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      {balanceMinor === null ? (
        <div data-testid="finyk-cash-setup">
          <p className="mb-3 text-style-body text-text">{t.setupPrompt}</p>
          <CashAmountForm
            label={t.amountLabel}
            hint={t.setupHint}
            submitLabel={t.create}
            onSubmit={onCreate}
          />
        </div>
      ) : (
        <div data-testid="finyk-cash-card">
          {!reconciling && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReconciling(true)}
            >
              {t.reconcile}
            </Button>
          )}
          {reconciling && (
            <CashAmountForm
              label={t.reconcileLabel}
              hint={t.reconcileHint}
              submitLabel={t.save}
              onSubmit={(minor) => {
                onSetActual(minor);
                setReconciling(false);
              }}
              onCancel={() => setReconciling(false)}
            />
          )}
          {onToggleOption && (
            <div className="mt-3 space-y-2" data-testid="finyk-cash-flow">
              <p className="text-style-label text-text">{d.cashFlowTitle}</p>
              <Switch
                size="sm"
                checked={flowOptions?.countDeposits === true}
                onChange={(on) => onToggleOption("countDeposits", on)}
                label={d.cashCountDeposits}
                description={d.cashCountDepositsHint}
              />
              <Switch
                size="sm"
                checked={flowOptions?.countPartialReversals === true}
                onChange={(on) => onToggleOption("countPartialReversals", on)}
                label={d.cashCountPartial}
                description={d.cashCountPartialHint}
              />
              {flowOptions?.countDeposits && deposits.length > 0 && (
                <ul className="space-y-1" aria-label={d.cashDepositsTitle}>
                  {deposits.map((dep) => (
                    <li
                      key={dep.id}
                      className="flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className="text-style-caption text-text">
                        {d.cashDepositRow} ·{" "}
                        {showBalance ? (
                          <Money amount={dep.amountMinor / 100} kopecks />
                        ) : (
                          "••••"
                        )}
                      </span>
                      {onIgnoreDeposit && (
                        <Button
                          type="button"
                          variant="text"
                          size="sm"
                          onClick={() => onIgnoreDeposit(dep.id)}
                        >
                          {d.cashDepositNotCash}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </DisclosureRow>
  );
}
