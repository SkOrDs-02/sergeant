import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n";
import { keepFieldFocusProps } from "@shared/lib/ui/keepFieldFocus";

/** Рядок кнопок форм «Активів»: головна дія і «Скасувати». */
export function FormActions({
  label,
  disabled,
  onSubmit,
  onCancel,
}: {
  label: string;
  disabled: boolean;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex gap-2">
      <Button
        {...keepFieldFocusProps}
        className="flex-1"
        size="sm"
        disabled={disabled}
        onClick={onSubmit}
        tone="ink"
        variant="solid"
      >
        {label}
      </Button>
      <Button
        {...keepFieldFocusProps}
        className="flex-1"
        size="sm"
        onClick={onCancel}
        variant="outline"
      >
        {messages.actions.cancel}
      </Button>
    </div>
  );
}
