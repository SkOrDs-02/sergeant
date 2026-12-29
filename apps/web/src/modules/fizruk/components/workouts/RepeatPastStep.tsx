/**
 * Last validated: 2026-12-29
 * Status: Active
 *
 * Крок «Повторити минуле» аркуша «Почати тренування»: останні завершені
 * тренування з кнопкою «Почати» в рядку, як у списку шаблонів.
 */
import type { Workout } from "@sergeant/fizruk-domain";
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { formatShortDate } from "../../lib/dateFmt";
import {
  joinMetaParts,
  workoutHistoryMetaLines,
  workoutRowTitle,
} from "../../lib/workoutHistoryRow";

const copy = fizrukPagesMessages.repeatPast;

export function RepeatPastStep({
  open,
  workouts,
  onClose,
  onBack,
  onRepeat,
  onOpenHistory,
}: {
  open: boolean;
  workouts: readonly Workout[];
  onClose: () => void;
  onBack: () => void;
  onRepeat: (workout: Workout) => void;
  onOpenHistory: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={copy.title}
      description={copy.description}
      closeLabel={copy.close}
      panelClassName="fizruk-sheet"
      zIndex={90}
      headerRight={
        <Button
          variant="outline"
          size="sm"
          className="h-9 min-h-[44px]"
          onClick={onBack}
          aria-label={copy.backAria}
        >
          {copy.back}
        </Button>
      }
    >
      <ul className="divide-y divide-line">
        {workouts.map((w) => {
          const title = workoutRowTitle(w);
          const date = formatShortDate(w.startedAt);
          return (
            <li key={w.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-style-body font-semibold text-text wrap-break-word">
                  {title}
                </div>
                <div className="text-style-caption text-muted">
                  {joinMetaParts(
                    [
                      date,
                      workoutHistoryMetaLines(w)
                        .secondary.slice(0, 2)
                        .join(", "),
                    ].filter(Boolean),
                  )}
                </div>
              </div>
              <Button
                variant="text"
                className="-mr-2 shrink-0"
                onClick={() => onRepeat(w)}
                aria-label={`${copy.start}: ${title}, ${date}`}
              >
                {copy.start}
              </Button>
            </li>
          );
        })}
      </ul>
      <Button variant="text" className="w-full my-2" onClick={onOpenHistory}>
        {copy.allHistory}
      </Button>
    </Sheet>
  );
}
