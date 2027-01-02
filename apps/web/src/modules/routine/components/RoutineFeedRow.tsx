/**
 * Last validated: 2026-12-24
 * Status: Active
 */
import { habitCountTarget, type Habit } from "@sergeant/routine-domain";
import { Button } from "@shared/components/ui/Button";
import { SwipeToAction } from "@shared/components/ui/SwipeToAction";
import { messages } from "@shared/i18n/uk";
import { cn } from "@shared/lib/ui/cn";
import type { RoutineCalendarActions } from "../context/RoutineCalendarContext";
import { completionNoteKey } from "../lib/completionNoteKey";
import { isSkipped } from "../lib/dayFeed";
import { parseDateKey } from "../lib/hubCalendarAggregate";
import type { HubCalendarEvent, RoutineState } from "../lib/types";
import { HabitCounterControl } from "./HabitCounterControl";
import { HabitStateButton } from "./HabitStateButton";
import { RoutineMomentLine } from "./RoutineMomentLine";

const M = messages.routine.feedRow;

/** Підпис рядка без службового «Звичка»: рядок і так звичка (v3.2, 11). */
function rowSubtitle(subtitle: string): string {
  const rest = subtitle.replace(/^Звичка(?: · )?/, "");
  return rest ? ` · ${rest}` : "";
}

/**
 * Підпис рядка в режимі одного дня: без дати й без «Звичка»/«Зроблено»
 * (стан і так на кнопці). Порожній рядок означає «підпису немає».
 */
function singleDayDetail(subtitle: string): string {
  return subtitle.replace(/^(?:Звичка|Зроблено)(?: · )?/, "").trim();
}

interface RoutineFeedRowProps extends Pick<
  RoutineCalendarActions,
  "onToggleHabit" | "onStepHabitCounter" | "onOpenModule"
> {
  e: HubCalendarEvent;
  routine: RoutineState;
  todayKey: string;
  /** Список одного дня: дата вже в заголовку, у рядку її немає. */
  oneDay: boolean;
  habit: Habit | undefined;
  onOpenDetail: (target: { habitId: string; date: string }) => void;
  onOpenPlan: (dateKey: string) => void;
  onOpenDayReport: (dateKey: string) => void;
}

/** Рядок стрічки: звичка, тренування або підписка. */
export function RoutineFeedRow({
  e,
  routine,
  todayKey,
  oneDay,
  habit,
  onToggleHabit,
  onStepHabitCounter,
  onOpenModule,
  onOpenDetail,
  onOpenPlan,
  onOpenDayReport,
}: RoutineFeedRowProps) {
  // Capture as a const so TypeScript narrows it to `string` inside
  // the guarded closures below without a non-null assertion.
  const habitId = e.habitId;
  // Звичка з лічильником (Р-1 (а)): «−» / «2 з 3» / «+» замість
  // кружка, якщо модуль дав дію кроку.
  const counterTarget = onStepHabitCounter ? habitCountTarget(habit) : null;
  const counterUnit = habit?.countUnit ?? undefined;
  const skipped = isSkipped(e, routine.skips);
  const dayDetail = skipped
    ? messages.routine.dayFeed.skipped
    : singleDayDetail(e.subtitle);
  return (
    <div className="border-b border-line">
      <SwipeToAction
        onSwipeRight={
          habitId && !e.completed && !skipped && e.date <= todayKey
            ? () => onToggleHabit(habitId, e.date)
            : undefined
        }
        onSwipeLeft={
          habitId && e.completed
            ? () => onToggleHabit(habitId, e.date)
            : undefined
        }
        // Кнопка стану вже виконує дію свайпу. Дубль поверх неї
        // перехоплює клік мишею навіть за нульової прозорості.
        showDesktopActions={counterTarget !== null}
        leftLabel={M.done}
        leftColor="bg-success-strong"
        rightLabel={M.undo}
        rightColor="bg-brand-strong"
      >
        <div className="py-1.5 flex flex-col gap-2">
          <div
            className={cn(
              "flex items-start justify-between gap-x-3 sm:gap-x-2",
              counterTarget !== null && "flex-wrap",
            )}
          >
            <div
              className={cn(
                "min-w-0 flex flex-col justify-center",
                counterTarget !== null ? "flex-[1_1_7rem]" : "flex-1",
                (e.habitId || e.fizruk) &&
                  "cursor-pointer min-h-[44px] rounded-lg focus-ring",
              )}
              role={e.habitId || e.fizruk ? "button" : undefined}
              data-routine-habit={habitId}
              data-routine-date={habitId ? e.date : undefined}
              tabIndex={e.habitId || e.fizruk ? 0 : undefined}
              onClick={() => {
                if (e.habitId)
                  onOpenDetail({ habitId: e.habitId, date: e.date });
                else if (e.fizruk) onOpenPlan(e.date);
              }}
              onKeyDown={(ev) => {
                if (
                  (e.habitId || e.fizruk) &&
                  (ev.key === "Enter" || ev.key === " ")
                ) {
                  ev.preventDefault();
                  if (e.habitId)
                    onOpenDetail({ habitId: e.habitId, date: e.date });
                  else if (e.fizruk) onOpenPlan(e.date);
                }
              }}
              aria-label={
                e.habitId
                  ? `Деталі: ${e.title}`
                  : e.fizruk
                    ? `План тренування: ${e.title}`
                    : undefined
              }
            >
              <p className="font-semibold text-text text-style-label-lg leading-snug [overflow-wrap:anywhere]">
                {e.title}
              </p>
              {oneDay ? (
                // Один день: дата вже в заголовку, стан видно з
                // кнопки праворуч. Лишається лише те, що додає
                // інформацію (час, «2 з 3»), повторний аудит
                // слопу 2026-12-15.
                dayDetail && (
                  <p className="text-style-label text-muted mt-0.5">
                    {dayDetail}
                  </p>
                )
              ) : (
                <p className="text-style-label text-muted mt-0.5">
                  {parseDateKey(e.date).toLocaleDateString("uk-UA", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                  })}
                  {skipped
                    ? ` · ${messages.routine.dayFeed.skipped}`
                    : rowSubtitle(e.subtitle)}
                </p>
              )}
            </div>
            <div className="ml-auto flex max-w-full shrink-0 items-start gap-2">
              {e.fizruk && (
                <Button
                  tone="neutral"
                  size="sm"
                  variant="outline"
                  className="h-9! px-3! text-style-label"
                  type="button"
                  onClick={() => onOpenPlan(e.date)}
                >
                  {M.details}
                </Button>
              )}
              {e.finykSub && typeof onOpenModule === "function" && (
                <Button
                  tone="neutral"
                  size="sm"
                  variant="outline"
                  className="h-9! px-3! text-style-label"
                  type="button"
                  onClick={() => onOpenModule("finyk", { hash: "assets" })}
                >
                  {M.finyk}
                </Button>
              )}
              {habitId && counterTarget !== null && !skipped && (
                <HabitCounterControl
                  name={e.title}
                  count={routine.counts?.[habitId]?.[e.date] ?? 0}
                  target={counterTarget}
                  unit={counterUnit}
                  done={e.completed === true}
                  futureDay={e.date > todayKey}
                  onStep={(d) => onStepHabitCounter?.(habitId, e.date, d)}
                />
              )}
              {habitId && (counterTarget === null || skipped) && (
                <HabitStateButton
                  completed={e.completed === true}
                  futureDay={e.date > todayKey}
                  skipped={skipped}
                  onClick={() =>
                    skipped
                      ? onOpenDayReport(e.date)
                      : onToggleHabit(habitId, e.date)
                  }
                  aria-label={
                    skipped
                      ? messages.routine.dayFeed.skippedChange.replace(
                          "{name}",
                          e.title,
                        )
                      : `Виконано: ${e.title}`
                  }
                />
              )}
            </div>
          </div>
          {habitId && <RoutineMomentLine target={habitId} onDate={e.date} />}
          {/* Нотатка відкривається тапом по рядку (аркуш
                          деталей); у рядку лише вона сама, коли вже є. */}
          {habitId &&
            e.completed &&
            routine.completionNotes?.[completionNoteKey(habitId, e.date)] && (
              <p className="text-style-label text-muted [overflow-wrap:anywhere]">
                {routine.completionNotes[completionNoteKey(habitId, e.date)]}
              </p>
            )}
        </div>
      </SwipeToAction>
    </div>
  );
}
