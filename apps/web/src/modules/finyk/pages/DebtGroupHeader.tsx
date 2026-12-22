/** Status: Active */
import { Button } from "@shared/components/ui/Button";
import { Money } from "@shared/components/ui/Money";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";

const t = finykPagesMessages.assets;

/** Заголовок групи боргів: чиї, скільки разом, «Додати». */
export function DebtGroupHeader({
  title,
  total,
  showBalance,
  onAdd,
  addAria,
}: {
  title: string;
  /** `null`, коли записів ще немає. */
  total: number | null;
  showBalance: boolean;
  onAdd: () => void;
  addAria: string;
}) {
  return (
    <div className="flex min-h-[60px] items-center gap-3 border-b border-line py-1.5">
      <h3 className="min-w-0 flex-1">
        <span className="block text-style-body font-semibold text-text">
          {title}
        </span>
        <span className="block text-style-caption text-muted tabular-nums">
          {total === null ? (
            t.noDebts
          ) : showBalance ? (
            <Money amount={total} tone="inherit" />
          ) : (
            "••••"
          )}
        </span>
      </h3>
      <Button
        variant="text"
        size="sm"
        className="-mr-2 shrink-0 text-style-label"
        onClick={onAdd}
        aria-label={addAria}
      >
        {t.add}
      </Button>
    </div>
  );
}
