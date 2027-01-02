/**
 * Last validated: 2026-12-25
 * Status: Active
 *
 * Валюта суми у формі ручного запису (макет погоджено власником 2026-12-25):
 * кнопка в полі суми, перерахунок у гривню під ним і свій курс.
 */
import { useId } from "react";
import type { UseFormRegister, UseFormSetValue } from "react-hook-form";
import { Button } from "@shared/components/ui/Button";
import { Select } from "@shared/components/ui/Select";
import { Input } from "@shared/components/ui/Input";
import { Label } from "@shared/components/ui/FormField";
import { Money } from "@shared/components/ui/Money";
import { finykManualFxMessages as t } from "@shared/i18n/uk.finykManualFx";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import { formatNumberUk } from "@sergeant/shared";
import { isManualFxCurrency } from "@sergeant/finyk-domain/domain/manualExpenseFx";
import type { ManualRateProblem } from "../hooks/useManualExpenseRate";
import {
  OWN_RATE,
  UAH_FIELDS,
  currencySymbol,
  parseRate,
  type ExpenseFormValues,
} from "./manualExpenseForm";

type CurrencyCode = keyof typeof t.currencies;
const CURRENCIES = Object.keys(t.currencies) as CurrencyCode[];

/** Кнопка валюти в полі суми: системний вибір поверх видимого знака. */
export function CurrencyPicker({
  currency,
  disabled,
  onChange,
}: {
  currency: string;
  disabled: boolean;
  onChange: (currency: string) => void;
}) {
  return (
    <span className="absolute right-2 top-2 flex h-12 min-w-14 items-center justify-center rounded-lg bg-panelHi pl-3 pr-9 text-text focus-within:ring-2 focus-within:ring-text">
      <span aria-hidden="true" className="text-style-title font-bold">
        {currencySymbol(currency)}
      </span>
      <span className="absolute inset-0">
        <Select
          aria-label={t.pickerLabel}
          value={currency}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="cursor-pointer opacity-0 disabled:opacity-0"
        >
          {CURRENCIES.map((code) => (
            <option key={code} value={code}>
              {t.currencies[code]}
            </option>
          ))}
        </Select>
      </span>
    </span>
  );
}

interface ManualExpenseRateRowProps {
  currency: string;
  rate: string;
  rateOn: string;
  /** Сума в гривні за цим курсом. */
  amountUah: number;
  rateError: string | undefined;
  problem: ManualRateProblem;
  disabled: boolean;
  register: UseFormRegister<ExpenseFormValues>;
  setValue: UseFormSetValue<ExpenseFormValues>;
}

export function ManualExpenseRateRow({
  currency,
  rate,
  rateOn,
  amountUah,
  rateError,
  problem,
  disabled,
  register,
  setValue,
}: ManualExpenseRateRowProps) {
  const rateId = useId();
  if (!isManualFxCurrency(currency)) return null;
  const symbol = currencySymbol(currency);
  const own = rateOn === OWN_RATE;
  const parsed = rateOn ? parseRate(rate) : null;

  return (
    <div className="mt-2">
      <div className="flex min-h-11 items-center gap-2">
        <p className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 tabular-nums">
          {amountUah > 0 && (
            <span className="text-style-body font-semibold text-text">
              ≈{" "}
              <Money
                amount={amountUah}
                kopecks={Math.round(amountUah * 100) % 100 !== 0}
                tone="inherit"
              />
            </span>
          )}
          {/* Лише стан курсу: сума й власний курс міняються на кожну цифру. */}
          <span
            role="status"
            aria-live={own && parsed !== null ? "off" : "polite"}
            className="text-style-caption text-muted"
          >
            {parsed !== null
              ? `${t.rate
                  .replace(
                    "{rate}",
                    formatNumberUk(parsed, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 6,
                    }),
                  )
                  .replace("{symbol}", symbol)}, ${
                  own
                    ? t.own
                    : t.nbu.replace(
                        "{day}",
                        formatDayMonth(new Date(`${rateOn}T12:00:00`)),
                      )
                }`
              : own
                ? problem && t[problem]
                : t.loading}
          </span>
        </p>
        {problem !== "signedOut" && (
          <Button
            type="button"
            variant="text"
            size="sm"
            className="shrink-0"
            disabled={disabled}
            aria-label={own ? undefined : t.changeAria}
            onClick={() =>
              setValue("rateOn", own ? UAH_FIELDS.rateOn : OWN_RATE)
            }
          >
            {own ? t.useNbu : t.change}
          </Button>
        )}
      </div>
      {own && (
        <div className="mt-1">
          <Label htmlFor={rateId}>
            {t.ownLabel.replace("{symbol}", symbol)}
          </Label>
          <Input
            id={rateId}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            maxLength={12}
            showCharCount={false}
            disabled={disabled}
            error={!!rateError}
            helperText={rateError}
            {...register("rate")}
          />
        </div>
      )}
    </div>
  );
}
