/**
 * Last validated: 2026-07-31
 * Status: Active
 *
 * Amount block for ManualExpenseSheet: large numeric input, voice dictation
 * and quick chips below. Extracted for Hard Rule #18.
 *
 * AI-CONTEXT: the `NumericAccessoryBar` (+10 / +100 / +500 / `.00` strip
 * that used to float under the focused amount field) was removed on
 * founder request 2026-07-31 — it covered the field on both the витрата
 * and надходження tabs and duplicated the numeric keypad. Merchant-driven
 * `amountSuggestions` below the input stay: they are real per-user amounts,
 * not blind increments.
 */
import { useEffect, useRef } from "react";
import type { MutableRefObject, ReactNode } from "react";
import type { UseFormRegister, UseFormSetValue } from "react-hook-form";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { Input } from "@shared/components/ui/Input";
import { Label } from "@shared/components/ui/FormField";
import { VoiceMicButton } from "@shared/components/ui/VoiceMicButton";
import {
  parseExpenseSpeech,
  formatMoney,
  formatNumberUk,
} from "@sergeant/shared";
import {
  canonicalizeAmountInput,
  formatMinorAsInput,
} from "@shared/lib/format/amount";
import { groupIntegerDigits } from "@shared/lib/format/digitGrouping";
import { useGroupedAmountField } from "@shared/hooks/useGroupedAmountField";
import { CurrencyPicker } from "./ManualExpenseCurrency";
import {
  UAH_FIELDS,
  currencySymbol,
  fixLeadingDecimalAmount,
  type ExpenseFormValues,
} from "./manualExpenseForm";

interface AmountSuggestion {
  value: number;
  personal: boolean;
}

interface ManualExpenseAmountSectionProps {
  amountId: string;
  amountSuggestions: AmountSuggestion[];
  amountError: string | undefined;
  amountNumeric: number;
  /** Валюта суми; рядок курсу під полем малює `rateRow`. */
  currency: string;
  onCurrencyChange: (currency: string) => void;
  rateRow: ReactNode;
  isSubmitting: boolean;
  register: UseFormRegister<ExpenseFormValues>;
  setValue: UseFormSetValue<ExpenseFormValues>;
  /**
   * UX-15: the parent sheet populates this ref with a "focus the amount
   * input" callback so batch entry ("Зберегти й додати ще") can jump the
   * cursor back to the amount field for the next item.
   */
  focusRef?: MutableRefObject<(() => void) | null>;
  /**
   * Фокус у полі при відкритті (форма додавання): без цього фокус-пастка
   * аркуша ставила його на «Закрити», і до суми було три Tab.
   */
  autoFocusOnOpen?: boolean;
  /** Enter у полі суми зберігає форму. */
  onEnterSubmit?: () => void;
}

export function ManualExpenseAmountSection({
  amountId,
  amountSuggestions,
  amountError,
  amountNumeric,
  currency,
  onCurrencyChange,
  rateRow,
  isSubmitting,
  register,
  setValue,
  focusRef,
  autoFocusOnOpen = false,
  onEnterSubmit,
}: ManualExpenseAmountSectionProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusRef = useRef(false);

  // Publish a focus callback to the parent (batch entry re-focus). Поки
  // триває сабміт, поле `disabled` і фокус на нього не стає, тож запит
  // відкладається до кінця сабміту (ефект нижче).
  useEffect(() => {
    if (!focusRef) return;
    focusRef.current = () => {
      const el = inputRef.current;
      if (!el) return;
      if (el.disabled) {
        pendingFocusRef.current = true;
        return;
      }
      el.focus();
    };
    return () => {
      focusRef.current = null;
    };
  }, [focusRef]);
  useEffect(() => {
    if (isSubmitting || !pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    inputRef.current?.focus();
  }, [isSubmitting]);
  // RHF owns the field ref; keep a local handle too so the batch-entry
  // re-focus callback above can drive the input directly.
  const amountReg = useGroupedAmountField(register("amount"));

  return (
    <div>
      <Label htmlFor={amountId}>
        Сума<span className="sr-only"> {currencySymbol(currency)}</span>
      </Label>
      <div className="flex items-start gap-2">
        {/* Сума єдина обовʼязкова, тож саме поле велике: окремого числа над
            ним немає, щоб та сама сума не стояла двічі. */}
        <div className="relative min-w-0 flex-1">
          <Input
            id={amountId}
            className="h-16 pr-20 text-[32px]! font-bold tabular-nums"
            // `type="text"` навмисно: `type="number"` віддає порожній
            // `value` для «12,50», тож нормалізація коми стала б неможливою.
            // `inputMode="decimal"` усе одно піднімає цифрову клавіатуру.
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            maxLength={20}
            showCharCount={false}
            {...(autoFocusOnOpen ? { "data-autofocus": "" } : {})}
            error={!!amountError}
            disabled={isSubmitting}
            helperText={amountError ?? undefined}
            {...amountReg}
            ref={(el) => {
              amountReg.ref(el);
              inputRef.current = el;
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                onEnterSubmit &&
                !isSubmitting &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                onEnterSubmit();
              }
            }}
            onBlur={(e) => {
              // «Виправити й показати результат»: « 12,50 » → 12.50. На
              // UA-клавіатурі кома — норма, тож показуємо, як зрозуміли,
              // замість inline-помилки. Невалідний ввід лишаємо як є —
              // помилка валідації має пояснювати саме те, що набрали.
              const canonical = groupIntegerDigits(
                canonicalizeAmountInput(
                  fixLeadingDecimalAmount(e.target.value),
                ),
              );
              if (canonical !== e.target.value) {
                setValue("amount", canonical, {
                  shouldDirty: true,
                  shouldValidate: Boolean(amountError),
                });
              }
              void amountReg.onBlur(e);
            }}
          />
          <CurrencyPicker
            currency={currency}
            disabled={isSubmitting}
            onChange={onCurrencyChange}
          />
        </div>
        {/* Гола іконка мікрофона губилася серед решти хрому форми — люди не
          розуміли, що витрату можна надиктувати цілком. Тому в неї є
          видимий підпис «Сказати».

          Підпис передається ПРОПОМ, а не сусіднім елементом. Раніше він
          стояв окремим `<span>` у цьому ж `div`, і тутешній коментар
          стверджував, що контейнер «сколапситься» разом із кнопкою. Не
          сколапсувався: `VoiceMicButton` повертає `null`, а span лишався
          сиротою — підпис без іконки в кожному сценарії, де голосу немає
          (провайдер не підтримується; з 2026-08-10 — вимкнений
          kill-switch). Привʼязка до компонента робить це неможливим. */}
        <VoiceMicButton
          module="finyk"
          size="md"
          label="Сказати голосом"
          caption="Сказати"
          captionWrapperClassName="pb-1"
          promptHint="Витрата у гривнях: кава 60 гривень, продукти 350 грн, таксі 200, обід 150."
          onResult={(transcript) => {
            const parsed = parseExpenseSpeech(transcript);
            if (!parsed) return;
            if (parsed.name) {
              setValue("description", parsed.name, { shouldDirty: true });
            }
            if (parsed.amount != null) {
              // Голос розбирає суму в гривнях.
              onCurrencyChange(UAH_FIELDS.currency);
              setValue(
                "amount",
                // Копійки зберігаємо: «59,90» → 59.90, а не 60.
                groupIntegerDigits(
                  formatMinorAsInput(Math.round(parsed.amount * 100)),
                ),
                {
                  shouldDirty: true,
                  shouldValidate: Boolean(amountError),
                },
              );
            }
          }}
        />
      </div>
      {rateRow}
      {amountSuggestions.length > 0 && currency === UAH_FIELDS.currency && (
        <ChoiceGroup
          size="sm"
          ariaLabel="Швидкі суми"
          // Один рядок, що гортається: у два він відсував категорію вниз.
          className="no-scrollbar mt-2 flex-nowrap overflow-x-auto [&>*]:shrink-0 [&>*]:grow"
          items={amountSuggestions.map(({ value, personal }) => ({
            value: String(value),
            label: (
              <span className="tabular-nums">{formatNumberUk(value)}</span>
            ),
            // Гривня вже стоїть у полі; скрінрідер чує її в кожній сумі.
            ariaLabel: personal
              ? `${formatMoney(value)} · часта сума`
              : formatMoney(value),
          }))}
          value={
            amountSuggestions.some(({ value }) => value === amountNumeric)
              ? String(amountNumeric)
              : null
          }
          onChange={(value) =>
            setValue("amount", groupIntegerDigits(value), {
              shouldDirty: true,
              shouldValidate: Boolean(amountError),
            })
          }
        />
      )}
    </div>
  );
}
