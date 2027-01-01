/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { memo, type DragEventHandler } from "react";
import { dateKeyInPauseInterval } from "@sergeant/routine-domain";
import { anchoredTodayKey } from "../../lib/dayAnchor";
import { messages } from "@shared/i18n/uk";
import { routinePagesMessages } from "@shared/i18n/uk.routinePages";
import { cn } from "@shared/lib/ui/cn";
import { IconButton } from "@shared/components/ui/IconButton";
import { Icon } from "@shared/components/ui/Icon";
import { NavRow } from "@shared/components/ui/NavRow";
import { recurrenceLabel } from "../../lib/recurrenceLabel";
import { fillName } from "../../lib/fillName";
import type { Habit } from "../../lib/types";
import { ROUTINE_OUTLINE_ICON_BUTTON } from "../routineIconButton";
import { formatDateShort } from "@shared/lib/time/formatDate";
import { parseDateKey } from "../../lib/weekUtils";

const COPY = routinePagesMessages.habits;

/** «28 лип.» замість сирого «2026-07-28»; рік лише коли він не поточний. */
function dayKeyShort(key: string): string {
  const date = parseDateKey(key);
  // ADR-0078: день-ключ звички належить пристрою, тож і «поточний рік» теж.
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time, no-restricted-syntax -- ADR-0078: особистий день звички device-local
  const thisYear = new Date().getFullYear();
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: той самий device-local рік
  const withYear = date.getFullYear() !== thisYear;
  return formatDateShort(date, { withYear }) || key;
}

export interface HabitListScore {
  value: string;
  period: string;
}

export interface HabitListItemProps {
  habit: Habit;
  score: HabitListScore | null;
  /** Режим «Змінити порядок»: стрілки замість переходу до картки звички. */
  reordering: boolean;
  dragging: boolean;
  onDragStart: DragEventHandler<HTMLLIElement>;
  onDragEnd: DragEventHandler<HTMLLIElement>;
  onDragOver: DragEventHandler<HTMLLIElement>;
  onDrop: DragEventHandler<HTMLLIElement>;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onOpen: () => void;
}

/**
 * Рядок активної звички веде до її картки: там зміна, пауза, архів і
 * видалення. Порядок міняється лише в режимі «Змінити порядок».
 */
export const HabitListItem = memo(function HabitListItem({
  habit: h,
  score,
  reordering,
  dragging,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  onMoveUp,
  onMoveDown,
  onOpen,
}: HabitListItemProps) {
  const recLabel = recurrenceLabel(h);

  const paused =
    h.paused || dateKeyInPauseInterval(h.pauseIntervals, anchoredTodayKey());

  const title = (
    <span className="flex items-center gap-1.5">
      {paused && (
        <span
          role="img"
          aria-label={messages.routine.streakCanvas.legendPauseTitle}
          className="h-[22px] w-[22px] shrink-0 rounded-full border border-dashed border-muted"
        />
      )}
      <span className="min-w-0 wrap-break-word">{h.name}</span>
    </span>
  );
  const caption = `${recLabel}${h.timeOfDay ? ` · ${h.timeOfDay}` : ""}${
    h.startDate && h.startDate > anchoredTodayKey()
      ? ` · з ${dayKeyShort(h.startDate)}`
      : ""
  }${h.endDate ? ` до ${dayKeyShort(h.endDate)}` : ""}`;

  if (!reordering) {
    return (
      <li>
        <NavRow
          title={title}
          caption={
            <span className="text-style-label">
              {score ? [caption, score.period].join(" · ") : caption}
            </span>
          }
          value={score?.value}
          stackValueWhenNarrow
          onClick={onOpen}
        />
      </li>
    );
  }

  return (
    <li
      draggable
      aria-grabbed={dragging}
      className={cn(
        "flex min-h-[52px] cursor-grab flex-wrap items-center gap-1 py-2 active:cursor-grabbing",
        dragging && "opacity-70",
      )}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <span className="max-w-full min-w-0 flex-[1_1_min-content]">
        <span className="block text-style-body font-semibold text-text">
          {title}
        </span>
        <span className="block text-style-caption text-muted">{caption}</span>
      </span>
      <span className="ml-auto flex gap-1">
        <IconButton
          size="sm"
          variant="ghost"
          className={ROUTINE_OUTLINE_ICON_BUTTON}
          aria-label={fillName(COPY.moveUp, h.name)}
          onClick={onMoveUp}
        >
          <Icon name="chevron-up" size="sm" aria-hidden />
        </IconButton>
        <IconButton
          size="sm"
          variant="ghost"
          className={ROUTINE_OUTLINE_ICON_BUTTON}
          aria-label={fillName(COPY.moveDown, h.name)}
          onClick={onMoveDown}
        >
          <Icon name="chevron-down" size="sm" aria-hidden />
        </IconButton>
      </span>
    </li>
  );
});
