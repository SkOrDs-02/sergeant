/**
 * Last validated: 2026-09-03
 * Status: Active
 */
import { useMemo, useState } from "react";
import { cn } from "@shared/lib/ui/cn";
import { Icon } from "@shared/components/ui/Icon";
import { IconButton } from "@shared/components/ui/IconButton";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import {
  habitScheduledOnDate,
  isFlexibleHabit,
  monthGrid,
  weekDoneCountExcludingDate,
  type HabitSkip,
} from "@sergeant/routine-domain";
import { formatMonthYear } from "@shared/lib/time/formatDate";
import { anchoredTodayDate } from "../lib/dayAnchor";
import { WEEKDAY_LABELS } from "../lib/routineConstants";
import type { Habit } from "../lib/types";
import { ROUTINE_OUTLINE_ICON_BUTTON } from "./routineIconButton";
import { messages } from "@shared/i18n/uk";
import { SKIP_REASON_LABELS } from "../lib/skipReasons";

interface MonthCursor {
  y: number;
  m: number;
}

export interface HabitMonthCalendarProps {
  habit: Habit;
  completions: string[];
  todayKey: string;
  skips?: Record<string, HabitSkip> | undefined;
}

export function HabitMonthCalendar({
  habit,
  completions,
  todayKey,
  skips,
}: HabitMonthCalendarProps) {
  // Device-local "current month" for the calendar cursor (ADR-0078,
  // cutover 2026-09-01 — consolidated page-audit § Theme 1 — 09 F3) so it
  // matches the user's own calendar, same anchor as `todayKey`.
  const now = anchoredTodayDate();
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- див. коментар вище
  const nowYear = now.getFullYear();
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- те саме
  const nowMonth = now.getMonth();
  const [calMonth, setCalMonth] = useState<MonthCursor>({
    y: nowYear,
    m: nowMonth,
  });

  const cells = useMemo(
    () => monthGrid(calMonth.y, calMonth.m).cells,
    [calMonth.y, calMonth.m],
  );
  const completionSet = useMemo(() => new Set(completions), [completions]);

  const calMonthTitle = formatMonthYear(new Date(calMonth.y, calMonth.m, 1));

  const goCalMonth = (delta: number) => {
    setCalMonth((c) => {
      let m = c.m + delta;
      let y = c.y;
      if (m > 11) {
        m = 0;
        y++;
      }
      if (m < 0) {
        m = 11;
        y--;
      }
      return { y, m };
    });
  };

  return (
    <section className="mb-7" aria-label="Календар виконань">
      <div className="flex items-center justify-between mb-2">
        <SectionHeading as="h3" size="lg">
          Календар
        </SectionHeading>
        <div className="flex items-center gap-2">
          <IconButton
            size="xs"
            variant="ghost"
            onClick={() => goCalMonth(-1)}
            className={ROUTINE_OUTLINE_ICON_BUTTON}
            aria-label="Попередній місяць"
          >
            <Icon name="chevron-left" size="xs" />
          </IconButton>
          <span className="text-style-caption text-text min-w-28 text-center first-letter:uppercase">
            {calMonthTitle}
          </span>
          <IconButton
            size="xs"
            variant="ghost"
            onClick={() => goCalMonth(1)}
            className={ROUTINE_OUTLINE_ICON_BUTTON}
            aria-label="Наступний місяць"
          >
            <Icon name="chevron-right" size="xs" />
          </IconButton>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAY_LABELS.map((wd) => (
          <div
            key={wd}
            className="text-center text-style-caption text-subtle font-medium pb-1"
          >
            {wd}
          </div>
        ))}
        {cells.map((day, i) => {
          if (day === null) return <div key={`e${i}`} />;
          const dk = `${calMonth.y}-${String(calMonth.m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          // Гнучка звичка («N разів на тиждень») перестає бути запланованою,
          // щойно тижневу ціль добрано — без `weekDoneCount` предикат завжди
          // істинний (`schedule.ts`), тож клітинка місяця показувала б
          // «заплановано» навіть після закритого тижня (аудит 2026-09,
          // PR-R4, той самий клас, що й денний звіт/bulk-mark/нагадування).
          const weekDoneCount = isFlexibleHabit(habit)
            ? weekDoneCountExcludingDate(completions, dk)
            : undefined;
          const scheduled = habitScheduledOnDate(habit, dk, {
            weekDoneCount,
          });
          const done = completionSet.has(dk);
          const skip = done ? undefined : skips?.[dk];
          const missed = !done && !skip && scheduled && dk < todayKey;
          const isToday = dk === todayKey;
          return (
            <div
              key={dk}
              className={cn(
                "aspect-square flex flex-col items-center justify-center text-style-label transition-colors",
                done
                  ? "text-text font-bold border-b-2 border-chart-routine"
                  : skip
                    ? "text-muted border-2 border-muted"
                    : missed
                      ? "text-muted border-b-2 border-line"
                      : scheduled
                        ? "text-muted"
                        : // eslint-disable-next-line sergeant-design/no-opacity-on-text-token -- незапланований день: неактивна клітинка, WCAG 1.4.3 її не покриває (той самий виняток, під яким `HabitDetailSheet.tsx` стоїть в allowlist `eslint.web.js`)
                          "text-subtle/50",
                isToday && "underline underline-offset-4",
              )}
              title={
                done
                  ? `${dk}: виконано`
                  : skip
                    ? `${dk}: ${messages.routine.statsRange.stateSkipped}, ${SKIP_REASON_LABELS[skip.reason]}`
                    : missed
                      ? `${dk}: ${messages.routine.statsRange.stateMissed}`
                      : scheduled
                        ? `${dk}: заплановано`
                        : dk
              }
            >
              {day}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-2 text-style-caption text-subtle">
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 rounded-[3px] bg-chart-routine" />
          Виконано
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 rounded-[3px] border-2 border-muted" />
          {messages.routine.streakCanvas.legendSkipTitle}
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 border-b-2 border-line" />
          {messages.routine.streakCanvas.legendGraceTitle}
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 rounded-[3px] border border-muted" />
          Заплановано
        </span>
      </div>
    </section>
  );
}
