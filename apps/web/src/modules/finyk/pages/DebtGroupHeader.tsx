/** Status: Active */
import { FinykSectionAdd } from "../components/FinykSectionAdd";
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
    <div className="flex min-h-[60px] flex-wrap items-center gap-3 border-b border-line py-1.5">
      <h3 className="min-w-0 flex-auto">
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
      <FinykSectionAdd label={addAria} onClick={onAdd} />
    </div>
  );
}
