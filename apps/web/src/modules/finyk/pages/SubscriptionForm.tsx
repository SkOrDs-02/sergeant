/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Аркуш нової підписки. Відкривається поверх «Плану» сам, без списку підписок.
 */
import { Input } from "@shared/components/ui/Input";
import { Label } from "@shared/components/ui/FormField";
import { Select } from "@shared/components/ui/Select";
import { Sheet } from "@shared/components/ui/Sheet";
import { messages } from "@shared/i18n";
import { NAME_MAX_LEN } from "@shared/lib/text/limits";
import { searchFieldProps } from "@shared/lib/ui/searchFieldProps";
import { formatNumberUk } from "@sergeant/shared";
import { getSubscriptionAmountMeta } from "@sergeant/finyk-domain/domain/subscriptionUtils";
import { MaxAmountMoneyInput } from "../components/MaxAmountHint";
import { SubscriptionPeriodFields } from "../components/SubscriptionPeriodFields";
import type { TxRowTx } from "../components/TxRow";
import { notifyFinykRoutineCalendarSync } from "../hubRoutineSync";
import type { Subscription } from "../hooks/useStorage";
import {
  EMPTY_NEW_SUBSCRIPTION,
  buildSubscriptionFromForm,
  type NewSubscriptionFields,
} from "../lib/subscriptionFormSave";
import { FormActions } from "./FormActions";

const t = messages.finyk.subscriptionPlan;

const isValidBillingDay = (value: string | number) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 31;
};

export function SubscriptionForm({
  newSub,
  setNewSub,
  setSubscriptions,
  setShowSubForm,
  transactions = [],
  showBalance = true,
  onAdded,
}: {
  newSub: NewSubscriptionFields;
  setNewSub: React.Dispatch<React.SetStateAction<NewSubscriptionFields>>;
  setSubscriptions: React.Dispatch<React.SetStateAction<Subscription[]>>;
  setShowSubForm: (v: boolean) => void;
  transactions?: readonly TxRowTx[];
  showBalance?: boolean;
  onAdded?: (() => void) | undefined;
}) {
  const period = newSub.period ?? "monthly";
  const monthMissing =
    period !== "monthly" && newSub.billingMonth === undefined;
  const baseValid =
    newSub.name.trim() !== "" && isValidBillingDay(newSub.billingDay);
  const keyword = newSub.keyword.trim();
  const match = getSubscriptionAmountMeta({ keyword }, [...transactions]);
  // Валюта рахунку; невідома лишається без символу. Приховані суми не
  // потрапляють навіть у DOM.
  const matchText = match.lastTx
    ? [
        `${t.keywordFound} ${match.lastTx.description || t.operation}`,
        showBalance &&
          match.amount !== null &&
          `${formatNumberUk(match.amount)} ${match.currency}`.trim(),
      ]
        .filter(Boolean)
        .join(" · ")
    : t.keywordNone;
  return (
    <Sheet
      open
      onClose={() => setShowSubForm(false)}
      title={t.newTitle}
      panelClassName="finyk-sheet"
      bodyClassName="px-5 pb-5 space-y-3"
      footer={
        <FormActions
          label={t.add}
          disabled={!baseValid || monthMissing}
          onSubmit={() => {
            const created = buildSubscriptionFromForm(
              newSub,
              crypto.randomUUID(),
            );
            if (!created) return;
            setSubscriptions((ss) => [...ss, created as Subscription]);
            notifyFinykRoutineCalendarSync();
            setNewSub(EMPTY_NEW_SUBSCRIPTION);
            setShowSubForm(false);
            onAdded?.();
          }}
          onCancel={() => setShowSubForm(false)}
        />
      }
    >
      <Input
        id="finyk-subscription-name"
        aria-label={t.nameLabel}
        placeholder={t.namePlaceholder}
        maxLength={NAME_MAX_LEN}
        showCharCount={false}
        value={newSub.name}
        onChange={(e) => setNewSub((a) => ({ ...a, name: e.target.value }))}
      />
      <Input
        aria-label={t.dayLabel}
        placeholder={t.dayLabel}
        type="number"
        min="1"
        max="31"
        value={newSub.billingDay}
        onChange={(e) =>
          setNewSub((a) => ({ ...a, billingDay: e.target.value }))
        }
      />
      <SubscriptionPeriodFields
        period={period}
        billingMonth={newSub.billingMonth}
        onChange={(next) => setNewSub((a) => ({ ...a, ...next }))}
      />
      {(!baseValid || monthMissing) && (
        <p className="text-style-caption text-subtle" role="status">
          {baseValid ? t.monthRequired : t.baseRequired}
        </p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="subscription-expected-amount" optional>
          {t.expectedAmount}
        </Label>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <MaxAmountMoneyInput
              id="subscription-expected-amount"
              placeholder="0"
              value={newSub.expected ?? ""}
              onValueChange={(next) =>
                setNewSub((a) => ({
                  ...a,
                  expected: next == null ? "" : String(next),
                }))
              }
            />
          </div>
          <div className="w-28 shrink-0">
            <Select
              aria-label={t.currencyLabel}
              value={newSub.currency}
              onChange={(e) =>
                setNewSub((a) => ({ ...a, currency: e.target.value }))
              }
            >
              <option value="UAH">₴ UAH</option>
              <option value="USD">$ USD</option>
              <option value="EUR">€ EUR</option>
            </Select>
          </div>
        </div>
        <p className="text-style-caption text-subtle">{t.expectedHint}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="subscription-transaction-keyword" optional>
          {t.keywordLabel}
        </Label>
        <Input
          id="subscription-transaction-keyword"
          aria-label={t.keywordLabel}
          // Поле стоїть посеред форми з іншими текстовими інпутами, тож без
          // явних `name`/`autocomplete` менеджер паролів має всі підстави
          // прийняти його за логін (див. `searchFieldProps.ts`). Побічно
          // знімає й автокапіталізацію: «netflix» не має ставати «Netflix».
          {...searchFieldProps("subscription-keyword-search")}
          placeholder={t.keywordPlaceholder}
          maxLength={NAME_MAX_LEN}
          showCharCount={false}
          value={newSub.keyword}
          onChange={(e) =>
            setNewSub((a) => ({ ...a, keyword: e.target.value }))
          }
        />
        <p className="text-style-caption text-subtle">
          {!keyword && newSub.expected ? t.keywordMissing : t.keywordHint}
        </p>
        {keyword && (
          <p className="text-style-caption text-subtle" role="status">
            {matchText}
          </p>
        )}
      </div>
    </Sheet>
  );
}
