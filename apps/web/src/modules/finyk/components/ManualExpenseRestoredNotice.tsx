/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Ненавʼязливий рядок над формою додавання: чернетку незбереженого запису
 * відновлено з памʼяті сесії, її можна одним тапом скинути.
 */
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import type { ManualExpenseKind } from "@sergeant/finyk-domain/domain/transactions";

const copy = messages.finyk.manualExpenseSheet;

export function ManualExpenseRestoredNotice({
  kind,
  disabled,
  onClear,
}: {
  kind: ManualExpenseKind;
  disabled: boolean;
  onClear: () => void;
}) {
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-2 text-style-caption text-subtle"
    >
      <span>
        {kind === "income" ? copy.restoredIncome : copy.restoredExpense}
      </span>
      <Button variant="text" size="sm" onClick={onClear} disabled={disabled}>
        {copy.restoredClear}
      </Button>
    </div>
  );
}
