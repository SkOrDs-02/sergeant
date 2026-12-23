/** Status: Active */
import { useState } from "react";
import {
  GRACE_EARN_EVERY_DAYS,
  GRACE_START_BUDGET,
  MAX_GRACE_BUDGET,
} from "@sergeant/routine-domain";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { cn } from "@shared/lib/ui/cn";
import { messages } from "@shared/i18n/uk";
import { fillTemplate } from "../lib/graceStockCopy";

const T = messages.routine.streakCanvas;

/** Легенда календаря звички: ті самі позначки, що й у клітинках місяця. */
export function HabitMarksLegend({ flexible }: { flexible: boolean }) {
  const [open, setOpen] = useState(false);
  const rows = [
    {
      mark: "border-b-2 border-chart-routine font-bold text-text",
      title: T.legendDoneTitle,
      body: T.legendDoneBody,
    },
    {
      mark: "border-2 border-muted text-muted",
      title: T.legendSkipTitle,
      body: T.legendSkipBody,
    },
    {
      mark: "border-b-2 border-line text-muted",
      title: T.legendGraceTitle,
      body: flexible
        ? T.legendGraceFlexBody
        : fillTemplate(T.legendGraceBody, {
            start: GRACE_START_BUDGET,
            every: GRACE_EARN_EVERY_DAYS,
            max: MAX_GRACE_BUDGET,
          }),
    },
    {
      mark: "border border-dashed border-muted text-muted",
      title: T.legendPauseTitle,
      body: T.legendPauseBody,
    },
    {
      mark: "text-subtle",
      title: T.legendOffTitle,
      body: T.legendOffBody,
    },
  ];
  return (
    <DisclosureRow
      title={T.legendHeading}
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.title} className="flex items-start gap-3">
            <span
              aria-hidden
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center text-style-label",
                row.mark,
              )}
            >
              7
            </span>
            <span>
              <span className="block text-style-label font-semibold text-text">
                {row.title}
              </span>
              <span className="block text-style-caption text-muted">
                {row.body}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </DisclosureRow>
  );
}
