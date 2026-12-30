/** @status Active */
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { messages } from "@shared/i18n/uk";

export function FinykSectionAdd({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <Button variant="text" size="sm" aria-label={label} onClick={onClick}>
      <Icon name="plus" size="md" aria-hidden />
      {messages.finyk.quickActions.add}
    </Button>
  );
}
