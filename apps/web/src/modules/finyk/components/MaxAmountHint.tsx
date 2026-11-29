/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Підказка під грошовим полем, що впирається в стелю суми.
 *
 * AI-CONTEXT: спільний `MoneyInput` мовчки обрізає ввід до `max`
 * (`useDecimalDraft`), тож форма бачить уже зклемплене значення. Рівність
 * стелі — єдиний сигнал, який є в неї на руках: людина, що ввела більше, лишалась
 * без жодного пояснення, чому в полі «10 000 000» (звіт 2026-11-29).
 */
import {
  AMOUNT_ERROR_MESSAGE,
  MAX_AMOUNT_HRYVNIA,
} from "@shared/lib/format/amount";

export function MaxAmountHint({
  value,
}: {
  value: number | string | null | undefined;
}) {
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(amount) || amount < MAX_AMOUNT_HRYVNIA) return null;
  return (
    <p className="text-style-caption text-muted" role="status">
      {AMOUNT_ERROR_MESSAGE["too-large"]}
    </p>
  );
}
