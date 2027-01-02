/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Коротка форма «Внести платіж» (борг) / «Отримав платіж» (дебіторка), IW3 п.1.
 * Сама нічого не пише: збирає суму, день, рахунок і нотатку й віддає їх
 * батькові, який створює ручну операцію й привʼязує її роллю «погашення».
 * Переплата не блокує запис, лише попереджає.
 */
import { useId, useState } from "react";
import { formatNumberUk } from "@sergeant/shared";
import { localTodayKey } from "@sergeant/finyk-domain/domain/assets";
import { Button } from "@shared/components/ui/Button";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { DateField } from "@shared/components/ui/DateField";
import { FIELD_LABEL, Input } from "@shared/components/ui/Input";
import { MoneyInput } from "@shared/components/ui/MoneyInput";
import { Sheet } from "@shared/components/ui/Sheet";
import { messages } from "@shared/i18n";
import { cn } from "@shared/lib/ui/cn";
import { keepFieldFocusProps } from "@shared/lib/ui/keepFieldFocus";
import { NAME_MAX_LEN } from "@shared/lib/text/limits";
import { classifyDateBound } from "@shared/lib/time/dateBounds";
import { HIDDEN_AMOUNT_MASK } from "../lib/balanceVisibility";

const t = messages.finyk.debtAssets;

export interface DebtPaymentInput {
  /** Сума в гривнях. */
  amount: number;
  /** День `YYYY-MM-DD` за годинником пристрою (ADR-0078). */
  dayKey: string;
  account: "cash" | null;
  note: string;
}

export function formatRest(rest: number): string {
  const fraction = Number.isInteger(rest) ? 0 : 2;
  return `${formatNumberUk(rest, {
    minimumFractionDigits: fraction,
    maximumFractionDigits: 2,
  })} ₴`;
}

export function DebtPaymentSheet({
  open,
  isReceivable,
  name,
  remaining,
  cashExists,
  showBalance,
  onSubmit,
  onClose,
}: {
  open: boolean;
  isReceivable: boolean;
  name: string;
  /** Залишок боргу в гривнях (для попередження про переплату). */
  remaining: number;
  cashExists: boolean;
  showBalance: boolean;
  onSubmit: (input: DebtPaymentInput) => void;
  onClose: () => void;
}) {
  // Стан живе в тілі, яке монтується разом з відкриттям, тож форма щоразу чиста.
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={isReceivable ? t.receiptTitle : t.paymentTitle}
      description={t.paymentDescription.replace("{name}", name)}
    >
      {open && (
        <PaymentForm
          isReceivable={isReceivable}
          remaining={remaining}
          cashExists={cashExists}
          showBalance={showBalance}
          onSubmit={onSubmit}
          onClose={onClose}
        />
      )}
    </Sheet>
  );
}

function PaymentForm({
  isReceivable,
  remaining,
  cashExists,
  showBalance,
  onSubmit,
  onClose,
}: Omit<Parameters<typeof DebtPaymentSheet>[0], "open" | "name">) {
  const today = localTodayKey();
  const amountId = useId();
  const noteId = useId();
  const legendId = useId();
  const [amount, setAmount] = useState<number | null>(null);
  const [touched, setTouched] = useState(false);
  const [day, setDay] = useState(today);
  const [account, setAccount] = useState<"cash" | null>(null);
  const [note, setNote] = useState("");

  const invalid = touched && (amount === null || amount <= 0);
  const dateInRange = day !== "" && classifyDateBound(day) !== "invalid";
  const futureDate = dateInRange && day > today;
  const canSaveDate = dateInRange && !futureDate;
  const over =
    amount !== null && amount > 0 && amount > Math.round(remaining * 100) / 100;

  const submit = () => {
    setTouched(true);
    if (amount === null || amount <= 0 || !canSaveDate) return;
    onSubmit({ amount, dayKey: day, account, note: note.trim() });
  };

  return (
    <div className="space-y-3">
      <MoneyInput
        id={amountId}
        label={t.amountLabel}
        value={amount}
        onValueChange={setAmount}
        error={invalid}
        helperText={invalid ? t.amountInvalid : undefined}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
      />
      {over && (
        <p
          role="status"
          className="text-style-caption text-warning-strong dark:text-warning"
        >
          {t.overRest.replace(
            "{rest}",
            showBalance ? formatRest(remaining) : HIDDEN_AMOUNT_MASK,
          )}
        </p>
      )}
      <DateField
        label={t.dateLabel}
        value={day}
        max={today}
        error={futureDate || undefined}
        helperText={
          futureDate ? messages.finyk.manualExpenseSheet.dateFuture : undefined
        }
        onChange={(e) => setDay(e.target.value)}
      />
      {cashExists && (
        <div>
          <p id={legendId} className={cn(FIELD_LABEL, "mb-1")}>
            {t.accountLegend}
          </p>
          <ChoiceGroup<"cash" | "none">
            items={[
              { value: "none", label: t.accountNone },
              { value: "cash", label: t.accountCash },
            ]}
            value={account === "cash" ? "cash" : "none"}
            onChange={(value) => setAccount(value === "cash" ? "cash" : null)}
            ariaLabelledBy={legendId}
            className="grid grid-cols-2"
          />
        </div>
      )}
      <Input
        id={noteId}
        label={t.noteLabel}
        helperText={t.noteHint}
        maxLength={NAME_MAX_LEN}
        showCharCount={false}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex gap-2">
        <Button
          type="button"
          variant="solid"
          tone="ink"
          size="sm"
          disabled={!canSaveDate}
          onClick={submit}
          {...keepFieldFocusProps}
        >
          {isReceivable ? t.saveReceipt : t.save}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {t.cancel}
        </Button>
      </div>
    </div>
  );
}
