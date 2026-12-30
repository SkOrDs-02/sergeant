/**
 * Status: Active
 * Ціни й суми позицій можуть містити знижки. Спільний useDecimalDraft
 * допускає лише невідʼємні числа. Тут зберігаємо також проміжні «-»,
 * «-0,» і порожній рядок, доки батько повертає ті самі копійки.
 */
import { useState } from "react";
import { Input, type InputSize } from "@shared/components/ui/Input";
import {
  applyDigitGrouping,
  groupIntegerDigits,
} from "@shared/lib/format/digitGrouping";
import { MAX_AMOUNT_HRYVNIA } from "@shared/lib/format/amount";
import { normalizeDecimalInput } from "@shared/lib/format/numberInput";
import { cn } from "@shared/lib/ui/cn";

export interface ReceiptMoneyInputProps {
  /** Значення в копійках (домен-інваріант) — конвертується в гривні лише
   * для показу/редагування тут. */
  kopiykas: number;
  allowNegative?: boolean;
  /** true зберігає явний нуль, false відрізняє порожнє поле. */
  known?: boolean | undefined;
  onCommitKopiykas: (kopiykas: number, known: boolean) => void;
  ariaLabel: string;
  /** Привʼязка до `<Label htmlFor>` — опційна: не кожен виклик має власний
   * лейбл (напр. `ReceiptReviewItemRow` покладається лише на `ariaLabel`). */
  id?: string | undefined;
  disabled?: boolean | undefined;
  /** `sm` у рядку позиції, `md` для суми чека в формі. */
  size?: InputSize | undefined;
  className?: string | undefined;
  /** Підсвітка помилки (той самий стан, що й в інших полях форм). */
  error?: boolean | undefined;
  /** Текст під полем; з `error` стає червоним і читається скрінрідером. */
  helperText?: string | undefined;
}

export function ReceiptMoneyInput({
  kopiykas,
  known,
  allowNegative = false,
  onCommitKopiykas,
  ariaLabel,
  id,
  disabled,
  size = "sm",
  className,
  error,
  helperText,
}: ReceiptMoneyInputProps) {
  const committed =
    known === false || (kopiykas === 0 && !known) ? null : kopiykas;
  const [draft, setDraft] = useState<{
    amount: number | null;
    text: string;
  } | null>(null);
  if (draft && draft.amount !== committed) setDraft(null);
  const value =
    draft?.text ??
    (committed === null ? "" : groupIntegerDigits(String(committed / 100)));
  return (
    // 16 px на тачі (анти-зум iOS, бета-фідбек 2026-08-18) і 44 px зону
    // дотику дають глобальне правило `base.css` і флор примітива.
    <Input
      id={id}
      size={size}
      type="text"
      inputMode="decimal"
      value={value}
      onChange={(event) => {
        const field = event.target;
        const raw = normalizeDecimalInput(field.value);
        const magnitude =
          allowNegative && raw.startsWith("-") ? raw.slice(1) : raw;
        if (magnitude && !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(magnitude))
          return;

        // Групування рахує цифри, тому каретку після мінуса зберігаємо окремо.
        const afterMinus =
          field.selectionStart === 1 && field.value.startsWith("-");
        const text = applyDigitGrouping(field, value);
        if (afterMinus) field.setSelectionRange(1, 1);
        const normalized = normalizeDecimalInput(text);
        const empty = normalized === "" || normalized === "-";
        const hryvnia = empty ? 0 : Number(normalized);
        const bounded = Math.max(
          -MAX_AMOUNT_HRYVNIA,
          Math.min(MAX_AMOUNT_HRYVNIA, hryvnia),
        );
        const amount = empty ? null : Math.round(bounded * 100);
        setDraft({
          amount: known === undefined && amount === 0 ? null : amount,
          text:
            bounded === hryvnia ? text : groupIntegerDigits(String(bounded)),
        });
        onCommitKopiykas(amount ?? 0, !empty);
      }}
      disabled={disabled}
      aria-label={ariaLabel}
      error={error}
      helperText={helperText}
      placeholder={known === false ? undefined : "0"}
      className={cn("px-2 text-right tabular-nums", className)}
    />
  );
}
