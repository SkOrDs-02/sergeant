/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чипи збережених фільтрів над списком «Операцій» (IW1): тап застосовує
 * набір, «×» видаляє. Активним виглядає чип, чий набір збігається з поточним.
 */
import { Icon } from "@shared/components/ui/Icon";
import { cn } from "@shared/lib/ui/cn";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import {
  sameSnapshot,
  type SavedTxFilter,
  type TxFilterSnapshot,
} from "./savedTxFilters";

const copy = finykOpsMessages.saved;

export interface SavedFiltersBarProps {
  filters: readonly SavedTxFilter[];
  current: TxFilterSnapshot;
  onApply: (filter: SavedTxFilter) => void;
  onRemove: (filter: SavedTxFilter) => void;
}

export function SavedFiltersBar({
  filters,
  current,
  onApply,
  onRemove,
}: SavedFiltersBarProps) {
  if (filters.length === 0) return null;
  return (
    <ul
      aria-label={copy.barLabel}
      className="flex flex-wrap items-center gap-2"
    >
      {filters.map((f) => {
        const active = sameSnapshot(f, current);
        return (
          <li
            key={f.id}
            className={cn(
              "inline-flex items-center rounded-full border text-style-label",
              active
                ? "border-finyk-strong bg-finyk-tint text-text"
                : "border-line bg-panel text-text",
            )}
          >
            <button
              type="button"
              aria-pressed={active}
              aria-label={copy.apply.replace("{name}", f.name)}
              onClick={() => onApply(f)}
              className="min-h-[36px] pointer-coarse:min-h-[44px] rounded-l-full pl-3 pr-1.5 text-left"
            >
              <span className="block max-w-[10rem] truncate">{f.name}</span>
            </button>
            <button
              type="button"
              aria-label={copy.delete.replace("{name}", f.name)}
              onClick={() => onRemove(f)}
              className="grid min-h-[36px] min-w-[36px] pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px] place-items-center rounded-r-full text-muted"
            >
              <Icon name="close" size="sm" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
