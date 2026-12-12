/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Рівень 3: частки боргу в розподілі не лишилось. Питаємо, а не відвʼязуємо
 * самі: людина може бути посеред редагування. Сума в тексті маскується, коли
 * суми приховано.
 */
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { messages } from "@shared/i18n/uk";
import { formatMoney } from "@sergeant/shared";
import { maskAmount } from "../lib/balanceVisibility";

const copy = messages.finyk.debtSplitSync;

export function DebtSplitUnlinkDialog({
  pending,
  showBalance,
  onConfirm,
  onDismiss,
}: {
  pending: { debtName: string; previousAmountUAH: number } | null;
  showBalance: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  if (!pending) return null;
  return (
    <ConfirmDialog
      open
      title={copy.unlinkTitle}
      description={copy.unlinkQuestion
        .replace("{debt}", pending.debtName)
        .replace(
          "{amount}",
          maskAmount(
            formatMoney(pending.previousAmountUAH, { maxFractionDigits: 2 }),
            !showBalance,
          ),
        )}
      confirmLabel={copy.unlinkConfirm}
      cancelLabel={copy.unlinkKeep}
      onConfirm={onConfirm}
      onCancel={onDismiss}
    />
  );
}
