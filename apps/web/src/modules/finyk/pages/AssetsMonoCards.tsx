import { BalanceReview } from "./BalanceReview";
import { useState } from "react";

import { Sheet } from "@shared/components/ui/Sheet";
import { Switch } from "@shared/components/ui/Switch";
import { Badge } from "@shared/components/ui/Badge";
import { Button } from "@shared/components/ui/Button";
import { AssetsGroupCard, usePersistedGroupOpen } from "./AssetsGroupCard";
import { cn } from "@shared/lib/ui/cn";
import { Money } from "@shared/components/ui/Money";
import { getAccountVisual } from "../lib/accountVisual";
import { accountCurrencySymbol } from "../lib/accountCurrencySymbol";
import {
  getMonoDebt,
  getMonoOwnFunds,
} from "@sergeant/finyk-domain/lib/accounts";
import { messages } from "@shared/i18n/uk";
import type { FxRates } from "@sergeant/finyk-domain/domain/subscriptionUtils";
import { AssetsMonoFxLine } from "./AssetsMonoFxLine";

const t = messages.finyk.monoCards;

/**
 * Список карток Monobank у Активах + аркуш «Враховувати картку».
 *
 * AI-CONTEXT: вимкнена картка НЕ зникає зі списку — інакше тумблер не було б
 * як повернути назад. Вона лишається видимою, приглушеною і підписаною
 * «Не враховується»; сам факт виключення живе в `finyk_hidden`
 * (`storage.hiddenAccounts`) і застосовується до балансів у `getMonoTotals`
 * та до транзакцій у `useUnifiedFinanceData`.
 */

interface CardAccount {
  id?: string | undefined;
  balance?: number | undefined;
  creditLimit?: number | undefined;
  currencyCode?: number | undefined;
  type?: string | undefined;
  maskedPan?: unknown;
  [extra: string]: unknown;
}

function currencySymbol(account: CardAccount): string {
  return accountCurrencySymbol(account.currencyCode, account["currency"]);
}

function firstMaskedPan(account: CardAccount): string | undefined {
  const pans = account.maskedPan;
  if (!Array.isArray(pans)) return undefined;
  const first = pans[0];
  return typeof first === "string" && first.length > 0 ? first : undefined;
}

export function AssetsMonoCards({
  accounts,
  hiddenAccounts,
  toggleHideAccount,
  showBalance,
  onConnectBank,
  fxRates,
}: {
  accounts: readonly CardAccount[];
  hiddenAccounts: readonly string[];
  toggleHideAccount: (id: string) => void;
  showBalance: boolean;
  /** Курси НБУ за кодом валюти: ними валютна картка входить у капітал. */
  fxRates?: FxRates | null | undefined;
  /**
   * Кнопка в порожній групі (немає банку): відкриває оверлей підключення
   * у `FinykApp` без навігації. Без обробника кнопки немає.
   */
  onConnectBank?: (() => void) | undefined;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [groupOpen, toggleGroup] = usePersistedGroupOpen(
    "finyk_assets_mono_cards_open_v1",
  );

  const openAccount = accounts.find((a) => a.id === openId);
  const openVisual = openAccount ? getAccountVisual(openAccount) : null;
  const openIncluded = openId !== null && !hiddenAccounts.includes(openId);

  return (
    <AssetsGroupCard
      title={t.sectionTitle}
      iconName="credit-card"
      iconClassName="text-muted"
      open={groupOpen}
      onToggle={toggleGroup}
    >
      {accounts.length === 0 && (
        <div className="flex flex-col items-start gap-2 px-1 py-3">
          <p className="text-style-body text-muted">{t.emptyHint}</p>
          {onConnectBank && (
            <Button variant="outline" size="sm" onClick={onConnectBank}>
              {messages.finykRedesign.connectMonobank}
            </Button>
          )}
        </div>
      )}
      {accounts.map((a, i) => {
        const visual = getAccountVisual(a);
        const id = a.id ?? "";
        const included = !hiddenAccounts.includes(id);
        const isCredit = (a.creditLimit ?? 0) > 0;
        // Кредитка: «Активи» показує лише власні кошти понад ліміт
        // (getMonoOwnFunds), не сирий balance — інакше сума виглядає
        // задвоєною з боргом кредитки у «Пасивах» (F-decision 1).
        const displayBalance = isCredit ? getMonoOwnFunds(a) : (a.balance ?? 0);
        // `getMonoDebt` повертає ГРИВНІ (вже поділені на 100), на відміну
        // від `getMonoOwnFunds`, що віддає копійки. Тому тут без /100.
        const creditDebt = isCredit ? getMonoDebt(a) : 0;
        return (
          <div key={id || i}>
            <button
              type="button"
              disabled={id === ""}
              onClick={() => setOpenId(id)}
              aria-label={`${visual.name}: ${t.settingsAriaSuffix}`}
              className={cn(
                "touch-target flex w-full flex-col gap-1 border-b border-line py-3 last:border-0 text-left transition-colors",
                "hover:bg-line/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/45",
                !included && "opacity-50",
              )}
            >
              <div className="flex w-full items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="min-w-0">
                    <div className="text-style-body font-semibold truncate">
                      {visual.name}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-style-caption text-subtle">
                        {included ? t.bankLabel : t.excluded}
                      </span>
                      {isCredit && (
                        <Badge variant="warning" size="xs">
                          {t.creditLabel}
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>
                <div className="text-style-body font-medium tabular-nums text-text text-right shrink-0">
                  {showBalance ? (
                    // `kopecks` увімкнено навмисно: це залишок на рахунку
                    // банку, де копійка — частина факту, а не шум. На
                    // зведених сумах (капітал, підсумки) вона вимкнена.
                    <Money
                      amount={displayBalance / 100}
                      kopecks
                      symbol={currencySymbol(a)}
                    />
                  ) : (
                    "••••"
                  )}
                </div>
              </div>
              {included && (
                <AssetsMonoFxLine
                  minor={displayBalance}
                  currencyCode={a.currencyCode}
                  fxRates={fxRates}
                  showBalance={showBalance}
                />
              )}
              {/*
              Кредитка з боргом інакше читається як порожня картка:
              зверху чесний 0 (власних коштів понад ліміт справді
              немає), а сам борг лежить у «Пасивах» без жодного
              натяку тут. Припис — місток між двома числами, а не
              друга сума: `getMonoDebt` тут ЛИШЕ показується, у
              капітал він входить рівно один раз, через
              `getMonoTotals().debt`.

              Припис іде ОКРЕМИМ рядком на всю ширину, а не в правій
              колонці: там він налазив на бейдж «кредитна» на вузькому
              екрані (звіт власника 2026-09-03).

              Ховається разом із балансом: під `showBalance = false`
              борг — така сама приватна цифра, як і залишок.
            */}
              {showBalance && creditDebt > 0 && (
                <div className="pl-13 text-style-caption text-warning-strong dark:text-warning">
                  {t.debtHintPrefix}{" "}
                  <Money
                    amount={creditDebt}
                    tone="inherit"
                    symbol={currencySymbol(a)}
                  />{" "}
                  {t.debtHintSuffix}
                </div>
              )}
            </button>
            {groupOpen &&
              id &&
              a["_source"] === "monobank" &&
              typeof a.currencyCode === "number" &&
              typeof a["lastSeenAt"] === "string" &&
              typeof a.balance === "number" && (
                <BalanceReview
                  accountId={id}
                  currencyCode={a.currencyCode}
                  symbol={currencySymbol(a)}
                  balance={a.balance}
                  seen={a["lastSeenAt"]}
                  showBalance={showBalance}
                />
              )}
          </div>
        );
      })}

      <Sheet
        open={openAccount != null}
        onClose={() => setOpenId(null)}
        title={openVisual?.name ?? t.fallbackName}
        {...(openAccount && firstMaskedPan(openAccount)
          ? { description: firstMaskedPan(openAccount) }
          : {})}
      >
        <Switch
          checked={openIncluded}
          onChange={() => {
            if (openId) toggleHideAccount(openId);
          }}
          label={t.includeLabel}
          description={t.includeHint}
        />
      </Sheet>
    </AssetsGroupCard>
  );
}
