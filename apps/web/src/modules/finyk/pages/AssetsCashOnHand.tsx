import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Money } from "@shared/components/ui/Money";
import { Switch } from "@shared/components/ui/Switch";
import { messages } from "@shared/i18n";
import type { CashFlowOptions } from "@sergeant/finyk-domain/domain/cashOnHand";
import {
  CASH_FLOW_OPTIONS_ENABLED,
  type CashFlowOptionKey,
} from "../lib/cashFlowOptions";
import { FinanceItemHeading } from "../components/FinanceItemHeading";
import { CashAmountForm } from "../components/CashAmountForm";
import { AssetsGroupCard, usePersistedGroupOpen } from "./AssetsGroupCard";

const t = messages.finyk.cashOnHand;
const d = messages.finyk.debtAssets;

/**
 * Група «Готівка на руках» в Активах (Р2.8): назва й дія, тоді баланс.
 * Без рахунку група пропонує ввести поточну суму (Р2.2), з рахунком дає
 * «Вказати фактичну суму» (Р2.3).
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
  const [groupOpen, toggleGroup] = usePersistedGroupOpen(
    "finyk_assets_cash_open_v1",
  );
  const [reconciling, setReconciling] = useState(false);

  return (
    <AssetsGroupCard
      title={t.title}
      iconName="wallet"
      open={groupOpen}
      onToggle={toggleGroup}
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
        <div data-testid="finyk-cash-card" className="py-1">
          <FinanceItemHeading
            title={t.title}
            actions={
              !reconciling && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setReconciling(true)}
                >
                  {t.reconcile}
                </Button>
              )
            }
            value={
              showBalance ? (
                // Копійки, як у балансі картки: це залишок, який звіряють.
                <Money amount={balanceMinor / 100} kopecks />
              ) : (
                "••••"
              )
            }
          />
          {balanceMinor < 0 && (
            <div
              className="mt-1 flex flex-wrap items-center gap-x-2"
              data-testid="finyk-cash-negative"
            >
              <p
                role="status"
                className="text-style-caption text-warning-strong dark:text-warning"
              >
                {d.cashNegative}
              </p>
              {!reconciling && (
                <Button
                  type="button"
                  variant="text"
                  size="sm"
                  onClick={() => setReconciling(true)}
                >
                  {d.cashNegativeAction}
                </Button>
              )}
            </div>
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
          {CASH_FLOW_OPTIONS_ENABLED && onToggleOption && (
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
    </AssetsGroupCard>
  );
}
