/**
 * Last validated: 2026-12-24
 * Status: Active
 */
import { cn } from "@shared/lib/ui/cn";
import { Button } from "@shared/components/ui/Button";
import { IconButton } from "@shared/components/ui/IconButton";
import { Icon } from "@shared/components/ui/Icon";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { messages } from "@shared/i18n/uk";
import { formatUaWeekdayDate } from "@shared/lib/time/uaWeekdayDate";
import { WEEKDAY_LABELS } from "../lib/routineConstants";
import { parseDateKey } from "../lib/hubCalendarAggregate";
import type { RoutineCalendarData } from "../context/RoutineCalendarContext";
import { ROUTINE_OUTLINE_ICON_BUTTON } from "./routineIconButton";

const M = messages.routine.month;

export type RoutineCalendarMonthGridProps = Pick<
  RoutineCalendarData,
  | "monthCursor"
  | "monthTitle"
  | "cells"
  | "monthDayProgress"
  | "completionRate"
  | "selectedDay"
  | "todayKey"
  | "goMonth"
  | "goToToday"
> & { onSelectDay: (key: string) => void };

/**
 * Календар місяця: назва, підсумок і сітка днів. Смужка під датою показує
 * частку зробленого за день; дні, які ще не настали, приглушені й без
 * смужки. Список обраного дня малює `RoutineCalendarPanel` під сіткою.
 */
export function RoutineCalendarMonthGrid({
  monthCursor,
  monthTitle,
  cells,
  monthDayProgress,
  completionRate,
  selectedDay,
  todayKey,
  goMonth,
  goToToday,
  onSelectDay,
}: RoutineCalendarMonthGridProps) {
  const monthKey = `${monthCursor.y}-${String(monthCursor.m + 1).padStart(2, "0")}`;
  const { completed, scheduled, rate } = completionRate;
  // Гнучкі звички дають дробові частки: тоді говорить лише відсоток.
  const summary =
    scheduled === 0 || monthKey > todayKey.slice(0, 7)
      ? null
      : Number.isInteger(completed) && Number.isInteger(scheduled)
        ? M.summary
            .replace("{done}", String(completed))
            .replace("{total}", String(scheduled))
        : M.summaryRate.replace("{rate}", String(Math.round(rate * 100)));

  return (
    <section className="mx-auto w-full max-w-2xl">
      <div className="flex items-center justify-between gap-2">
        <SectionHeading
          as="h2"
          size="lg"
          className="min-w-0 first-letter:uppercase"
        >
          {monthTitle}
        </SectionHeading>
        <div className="flex shrink-0 items-center gap-1.5">
          {monthKey !== todayKey.slice(0, 7) && (
            <Button variant="text" size="sm" onClick={goToToday}>
              {M.toToday}
            </Button>
          )}
          <IconButton
            size="md"
            variant="ghost"
            className={ROUTINE_OUTLINE_ICON_BUTTON}
            onClick={() => goMonth(-1)}
            aria-label={M.prev}
          >
            <Icon name="chevron-left" size="sm" />
          </IconButton>
          <IconButton
            size="md"
            variant="ghost"
            className={ROUTINE_OUTLINE_ICON_BUTTON}
            onClick={() => goMonth(1)}
            aria-label={M.next}
          >
            <Icon name="chevron-right" size="sm" />
          </IconButton>
        </div>
      </div>
      {summary && (
        <p className="text-style-label text-muted tabular-nums">{summary}</p>
      )}

      <div className="mb-1 mt-4 grid grid-cols-7 gap-1 text-center text-style-caption text-subtle">
        {WEEKDAY_LABELS.map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, i) => {
          if (day == null) return <div key={`e-${i}`} />;
          const key = `${monthKey}-${String(day).padStart(2, "0")}`;
          const sel = selectedDay === key;
          const future = key > todayKey;
          const progress = future ? undefined : monthDayProgress.get(key);
          const label = formatUaWeekdayDate(parseDateKey(key), {
            withYear: true,
          });
          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelectDay(key)}
              aria-label={
                progress
                  ? M.dayAria
                      .replace("{day}", label)
                      .replace("{done}", String(progress.completed))
                      .replace("{total}", String(progress.scheduled))
                  : label
              }
              aria-pressed={sel}
              aria-current={key === todayKey ? "date" : undefined}
              // data-compact: глобальна сітка 44px на coarse давала клітинці
              // мінімальну ширину 44px, а колонка на 360px має ~38px, і сусідні
              // зони натиску накладались. Висота 44px лишається, ширина = колонка.
              data-compact
              className={cn(
                "focus-ring flex min-h-[44px] w-full min-w-0 flex-col items-center justify-center gap-1 rounded-lg border-2 px-1 text-style-label tabular-nums transition-colors",
                sel ? "border-text" : "border-transparent",
                future ? "text-subtle" : "font-semibold text-text",
                key === todayKey && !sel && "underline underline-offset-4",
              )}
            >
              <span aria-hidden>{day}</span>
              {!future && (
                <span
                  aria-hidden
                  className={cn(
                    "block h-1 w-full max-w-9 overflow-hidden rounded-full",
                    progress && "bg-line",
                  )}
                >
                  {progress && (
                    <span
                      className="block h-full rounded-full bg-chart-routine"
                      style={{
                        width: `${(progress.completed / progress.scheduled) * 100}%`,
                      }}
                    />
                  )}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
