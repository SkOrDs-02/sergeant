/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Форма «Внести платіж» (борг) / «Отримав платіж» (дебіторка). Спершу питає,
 * як пройшли гроші (рішення власника 2026-12-28): «Карткою» привʼязує операцію,
 * яка вже є в списку, «Готівкою» створює нову. Сама нічого не пише, віддає
 * результат батькові. Переплата не блокує запис, лише попереджає.
 */
import { useId, useState } from "react";
import { localTodayKey } from "@sergeant/finyk-domain/domain/assets";
import { Button } from "@shared/components/ui/Button";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { DateField } from "@shared/components/ui/DateField";
import { FIELD_LABEL, Input } from "@shared/components/ui/Input";
import { MoneyInput } from "@shared/components/ui/MoneyInput";
import { Sheet } from "@shared/components/ui/Sheet";
import { messages } from "@shared/i18n";
import {
  classifyDateBound,
  HARD_MAX_DAY_KEY,
} from "@shared/lib/time/dateBounds";
import { cn } from "@shared/lib/ui/cn";
import { keepFieldFocusProps } from "@shared/lib/ui/keepFieldFocus";
import { NAME_MAX_LEN } from "@shared/lib/text/limits";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import {
  useDebtPaymentOperations,
  type DebtPaymentOperationsSource,
} from "../hooks/useDebtPaymentOperations";
import { HIDDEN_AMOUNT_MASK } from "../lib/balanceVisibility";
import { formatRest } from "../lib/debtPaymentText";
import { DebtPaymentOperationPicker } from "./DebtPaymentOperationPicker";
import { OverRestNotice } from "./OverRestNotice";

const t = messages.finyk.debtAssets;

export interface DebtPaymentInput {
  /** Сума в гривнях. */
  amount: number;
  /** День `YYYY-MM-DD` за годинником пристрою (ADR-0078). */
  dayKey: string;
  account: "cash" | null;
  note: string;
}

type Method = "card" | "cash";

interface DebtPaymentSheetProps {
  /** `null`: аркуш закрито. */
  source: DebtPaymentOperationsSource | null;
  /** Залишок боргу в гривнях (для попередження про переплату). */
  remaining: number;
  cashExists: boolean;
  showBalance: boolean;
  onSubmit: (input: DebtPaymentInput) => void;
  onLink: (tx: Transaction) => void;
  /** Повний список операцій із пошуком і ролями. */
  onBrowseAll: () => void;
  onClose: () => void;
}

export function DebtPaymentSheet({ source, ...rest }: DebtPaymentSheetProps) {
  const isReceivable = source?.target.kind === "receivable";
  // Стан живе в тілі, яке монтується разом з відкриттям, тож форма щоразу чиста.
  return (
    <Sheet
      open={source !== null}
      onClose={rest.onClose}
      title={isReceivable ? t.receiptTitle : t.paymentTitle}
      description={t.paymentDescription
        .replace("{name}", source?.target.item.name ?? "")
        .replace(
          "{rest}",
          rest.showBalance ? formatRest(rest.remaining) : HIDDEN_AMOUNT_MASK,
        )}
    >
      {source && <PaymentBody source={source} {...rest} />}
    </Sheet>
  );
}

function PaymentBody({
  source,
  remaining,
  cashExists,
  showBalance,
  onSubmit,
  onLink,
  onBrowseAll,
  onClose,
}: DebtPaymentSheetProps & { source: DebtPaymentOperationsSource }) {
  const legendId = useId();
  const [method, setMethod] = useState<Method>("card");
  const [manual, setManual] = useState(false);
  const operations = useDebtPaymentOperations(source, remaining);
  const isReceivable = source.target.kind === "receivable";
  // Без банку й без ручних операцій обирати нема з чого: одразу форма.
  const nothingToPick = !source.hasBank && operations.candidates.length === 0;
  const picking = method === "card" && !manual && !nothingToPick;

  return (
    <div className="space-y-4">
      <div>
        <p id={legendId} className={cn(FIELD_LABEL, "mb-1")}>
          {t.methodLegend}
        </p>
        <ChoiceGroup<Method>
          items={[
            { value: "card", label: t.methodCard },
            { value: "cash", label: t.methodCash },
          ]}
          value={method}
          onChange={setMethod}
          ariaLabelledBy={legendId}
          className="grid grid-cols-2"
        />
      </div>
      {picking ? (
        <DebtPaymentOperationPicker
          operations={operations}
          isReceivable={isReceivable}
          remaining={remaining}
          showBalance={showBalance}
          onLink={onLink}
          onBrowseAll={onBrowseAll}
          onManual={() => setManual(true)}
        />
      ) : (
        <PaymentForm
          isReceivable={isReceivable}
          remaining={remaining}
          account={method === "cash" && cashExists ? "cash" : null}
          hint={
            method === "card" && source.hasBank
              ? t.newCardOperationHint
              : t.newOperationHint
          }
          showBalance={showBalance}
          onSubmit={onSubmit}
          onClose={onClose}
          onBack={
            method === "card" && !nothingToPick
              ? () => setManual(false)
              : undefined
          }
        />
      )}
    </div>
  );
}

function PaymentForm({
  isReceivable,
  remaining,
  account,
  hint,
  showBalance,
  onSubmit,
  onClose,
  onBack,
}: Pick<
  DebtPaymentSheetProps,
  "remaining" | "showBalance" | "onSubmit" | "onClose"
> & {
  isReceivable: boolean;
  account: "cash" | null;
  hint: string;
  /** Назад до вибору операції; немає, коли обирати нема з чого. */
  onBack: (() => void) | undefined;
}) {
  const today = localTodayKey();
  const amountId = useId();
  const noteId = useId();
  const [amount, setAmount] = useState<number | null>(null);
  const [touched, setTouched] = useState(false);
  const [day, setDay] = useState(today);
  const [note, setNote] = useState("");

  const invalid = touched && (amount === null || amount <= 0);
  const dateBound = classifyDateBound(day, today);
  const futureDate = dateBound !== "invalid" && day > today;
  const validDate = dateBound !== "invalid" && !futureDate;
  const submit = () => {
    setTouched(true);
    if (amount === null || amount <= 0 || !validDate) return;
    onSubmit({ amount, dayKey: day, account, note: note.trim() });
  };

  return (
    <div className="space-y-3">
      <p className="text-style-caption text-muted">{hint}</p>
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
      <OverRestNotice
        amount={amount}
        remaining={remaining}
        showBalance={showBalance}
      />
      <DateField
        label={t.dateLabel}
        value={day}
        max={today < HARD_MAX_DAY_KEY ? today : HARD_MAX_DAY_KEY}
        error={futureDate || undefined}
        helperText={
          futureDate ? messages.finyk.manualExpenseSheet.dateFuture : undefined
        }
        onChange={(e) => setDay(e.target.value)}
      />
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
          disabled={!validDate}
          onClick={submit}
          {...keepFieldFocusProps}
        >
          {isReceivable ? t.saveReceipt : t.save}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {t.cancel}
        </Button>
      </div>
      {onBack && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          onClick={onBack}
        >
          {t.backToOperations}
        </Button>
      )}
    </div>
  );
}
