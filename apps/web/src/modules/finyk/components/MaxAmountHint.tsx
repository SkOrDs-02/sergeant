/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Підказка під грошовим полем, що впирається в стелю суми.
 *
 * AI-CONTEXT: спільний `MoneyInput` мовчки обрізає ввід до `max`
 * (`useDecimalDraft`), тож форма в стані бачить уже зклемплене значення, а
 * рівність стелі не відрізнити від «людина ввела рівно стелю» (це допустиме
 * значення, підказки там бути не повинно). Тому обгортка слухає СИРИЙ ввід:
 * `onChange` бульбашкою доходить від інпута до обгортки раніше, ніж
 * `MoneyInput` зклемпить текст, і порівнюємо те, що людина справді набрала.
 * Підказка привʼязана до поля через `aria-describedby` (render-prop).
 */
import { useId, useState, type ChangeEvent, type ReactNode } from "react";
import {
  MoneyInput,
  type MoneyInputProps,
} from "@shared/components/ui/MoneyInput";
import {
  AMOUNT_ERROR_MESSAGE,
  MAX_AMOUNT_HRYVNIA,
} from "@shared/lib/format/amount";

/** Чи перевищує сирий текст поля стелю (пробіли-групи, кома як роздільник; `\s` покриває й нерозривні). */
export function rawExceedsMaxAmount(raw: string): boolean {
  const normalized = raw.replace(/\s/g, "").replace(",", ".");
  if (normalized === "") return false;
  const n = Number(normalized);
  return Number.isFinite(n) && n > MAX_AMOUNT_HRYVNIA;
}

export function MaxAmountField({
  children,
}: {
  /** Отримує id підказки (лише поки вона показана) для `aria-describedby` поля. */
  children: (describedBy: string | undefined) => ReactNode;
}) {
  const hintId = useId();
  const [exceeded, setExceeded] = useState(false);
  return (
    <div
      role="group"
      onChange={(e: ChangeEvent<HTMLDivElement>) => {
        const target = e.target as unknown;
        if (target instanceof HTMLInputElement) {
          setExceeded(rawExceedsMaxAmount(target.value));
        }
      }}
    >
      {children(exceeded ? hintId : undefined)}
      {exceeded && (
        <p
          id={hintId}
          className="mt-1 text-style-caption text-muted"
          role="status"
        >
          {AMOUNT_ERROR_MESSAGE["too-large"]}
        </p>
      )}
    </div>
  );
}

/** `MoneyInput` зі стелею-підказкою: `aria-describedby` виставляється сам. */
export function MaxAmountMoneyInput(props: MoneyInputProps) {
  return (
    <MaxAmountField>
      {(describedBy) => (
        <MoneyInput {...props} aria-describedby={describedBy} />
      )}
    </MaxAmountField>
  );
}
