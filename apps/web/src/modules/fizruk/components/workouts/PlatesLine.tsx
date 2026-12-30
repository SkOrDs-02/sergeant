/**
 * Last validated: 2026-12-30
 * Status: Active
 */
import { plateLoad } from "@sergeant/fizruk-domain";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { plateLoadText } from "../../lib/plateText";

export interface PlatesLineProps {
  weightKg: number;
  barKg: number;
  plates: readonly number[];
  /** `null`, коли розминку вже додано чи робочі підходи почались. */
  onOpenWarmup: (() => void) | null;
}

/** Рядок під поточним підходом: диски на бік і вхід у розминкові підходи. */
export function PlatesLine({
  weightKg,
  barKg,
  plates,
  onOpenWarmup,
}: PlatesLineProps) {
  return (
    <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-x-3">
      <span className="text-style-label tabular-nums text-text">
        {plateLoadText(plateLoad(weightKg, barKg, plates), barKg)}
      </span>
      {onOpenWarmup ? (
        <Button
          type="button"
          variant="text"
          className="-mx-2"
          onClick={onOpenWarmup}
        >
          {messages.fizruk.plates.warmupTitle}
        </Button>
      ) : null}
    </div>
  );
}
