/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Дистанція в кілометрах з десятковою комою; зберігання в метрах. Одне поле
 * на два місця: підсумкове кардіо вправи (`WorkoutItemCardioFields`) і рядок
 * підходу (`SetMeasureFields`).
 */
import { useState, type Ref } from "react";
import { Input } from "@shared/components/ui/Input";
import { messages } from "@shared/i18n/uk";
import { MAX_DISTANCE_M } from "../../lib/numericBounds";

export const kmToText = (meters: number | undefined): string =>
  meters ? String(meters / 1000).replace(".", ",") : "";

/** Текст у км -> метри зі стелею; `over` - вписане понад стелю. */
export function parseKm(text: string): { meters: number; over: boolean } {
  const km = Number(text.replace(",", "."));
  if (!Number.isFinite(km) || km <= 0) return { meters: 0, over: false };
  const meters = Math.round(km * 1000);
  return {
    meters: Math.min(meters, MAX_DISTANCE_M),
    over: meters > MAX_DISTANCE_M,
  };
}

const textToMeters = (text: string): number => parseKm(text).meters;

const DEFAULT_CLASS =
  "tabular-nums read-only:opacity-70 read-only:cursor-not-allowed";

/**
 * Чернетку не переформатовуємо під час набору («0» не стирається, «5,2555» не
 * стрибає на «5,256», «5,» лишається); канонічний вигляд ставимо на blur.
 */
export function DistanceKmField({
  meters,
  readOnly,
  onChange,
  onOverflow,
  className = DEFAULT_CLASS,
  size,
  ariaLabel,
  placeholder,
  inputRef,
  describedBy,
}: {
  meters: number | undefined;
  readOnly: boolean;
  onChange: (m: number) => void;
  /** Стеля спрацювала (`true`) чи ввід знову в межах (`false`). */
  onOverflow?: ((over: boolean) => void) | undefined;
  className?: string | undefined;
  size?: "sm" | undefined;
  ariaLabel?: string | undefined;
  placeholder?: string | undefined;
  inputRef?: Ref<HTMLInputElement> | undefined;
  describedBy?: string | undefined;
}) {
  const c = messages.fizruk.sessionExtra.cardio;
  const [text, setText] = useState(() => kmToText(meters));
  const [lastMeters, setLastMeters] = useState(meters);
  if (lastMeters !== meters) {
    setLastMeters(meters);
    // Зовнішня зміна (відкат, інший пристрій) переписує чернетку; відлуння
    // власного вводу ні.
    if (textToMeters(text) !== (meters ?? 0)) setText(kmToText(meters));
  }
  return (
    <Input
      ref={inputRef}
      {...(size ? { size } : {})}
      className={className}
      type="text"
      inputMode="decimal"
      placeholder={placeholder ?? c.kmPlaceholder}
      aria-label={ariaLabel ?? c.kmAria}
      aria-invalid={describedBy ? true : undefined}
      aria-describedby={describedBy}
      value={text}
      readOnly={readOnly}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const raw = e.target.value;
        if (!/^[\d.,]*$/.test(raw)) return;
        setText(raw);
        const { meters: m, over } = parseKm(raw);
        onOverflow?.(over);
        onChange(m);
      }}
      onBlur={() => {
        setText(kmToText(textToMeters(text)));
        onOverflow?.(false);
      }}
    />
  );
}
