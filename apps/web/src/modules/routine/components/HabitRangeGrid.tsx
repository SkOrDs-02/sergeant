import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
/**
 * Last validated: 2026-08-17
 * Status: Active
 *
 * Per-habit сітка відміток за короткий зріз: один рядок клітинок на кожну
 * звичку, ліворуч давніше — праворуч сьогодні.
 *
 * Доповнює `HabitHeatmap`, не заміняє його. Агрегований хітмап відповідає
 * «наскільки щільний був день узагалі», але не «яка саме звичка провалилась»;
 * цей компонент відповідає на друге питання — і саме тому живе лише на
 * коротких зрізах (7–30 днів), де клітинка ще має видимий розмір. Розподіл
 * зрізів між двома візуалізаціями — у `lib/statsRanges.ts`.
 *
 * Клітинки НЕ інтерактивні навмисно: 8–40px квадрат не може мати 44px
 * touch-target, а робити їх кнопками з `data-compact` (як у хітмапі) тут
 * нема за що — деталі дня вже доступні у стрічці «Огляду». Тому рядок
 * оголошується скрінрідеру одним `role="img"` із підсумком, а клітинки
 * лишаються декоративними.
 */
import { useState, useMemo } from "react";
import {
  buildHabitRangeRows,
  dateKeyInPauseInterval,
  isFlexibleHabit,
  roundedCompletionCounts,
  WEEKDAY_LABELS,
} from "@sergeant/routine-domain";
import type { HabitRangeCellState } from "@sergeant/routine-domain";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { cn } from "@shared/lib/ui/cn";
import { RoutineEmptyGate } from "./RoutineEmptyGate";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { messages } from "@shared/i18n/uk";
import { routinePagesMessages } from "@shared/i18n/uk.routinePages";
import { anchoredTodayDate } from "../lib/dayAnchor";
import type { Habit, RoutineState } from "../lib/types";

const M = messages.routine.statsRange;
const COPY = routinePagesMessages.stats;

/**
 * Заливка клітинки за станом: один рожевий (виконано) + впорядкований
 * сірий рамп на три щаблі.
 *
 * AI-CONTEXT: спершу `missed` брав нульовий щабель хітмапної шкали
 * (`HEATMAP.levels[0]`) заради спільної мови двох візуалізацій на одній
 * сторінці. Браузерна перевірка 2026-08-17 це відкинула: у «Чорнилі» той
 * щабель — `bg-line/25`, а `unscheduled` був `/10`, і на клітинці 9×9 px
 * різниця між «пропустив» і «не було в розкладі» зникала — рядок звички,
 * яка в цьому вікні майже не планувалась, читався як порожній баг. Тому
 * тут власний рамп 10 → 30 → 55: кроки зареєстровані, порядок збігається з
 * «тяжкістю» стану, і 9px-клітинка розрізняє всі три.
 *
 * `skipped` навмисно сірий, а не проміжний рожевий щабель: «не зміг» —
 * не часткове виконання (канон §5).
 *
 * У темній `chart-routine` дає rose-400, і десятки клітинок поспіль
 * горіли насиченим рожевим (інвентар v3.1, Д2); там виконане бере
 * приглушений щабель `routine-tint-label`.
 */
type DayState = HabitRangeCellState | "pause";
const CELL_BG: Record<DayState, string> = {
  done: "bg-chart-routine dark:bg-routine-tint-label",
  skipped: "border-2 border-muted bg-transparent",
  pause: "border border-dashed border-muted bg-panel",
  missed: "bg-line/55",
  unscheduled: "border border-line bg-transparent",
};
const CELL_LABEL: Record<DayState, string> = {
  done: M.stateDone,
  skipped: M.stateSkipped,
  pause: M.statePaused,
  missed: M.stateMissed,
  unscheduled: M.stateUnscheduled,
};
function displayState(
  cell: { state: HabitRangeCellState; dateKey: string; isToday: boolean },
  habit: Habit | undefined,
): DayState {
  if (cell.state !== "unscheduled" || !habit) return cell.state;
  return dateKeyInPauseInterval(habit.pauseIntervals, cell.dateKey) ||
    (habit.paused && cell.isToday)
    ? "pause"
    : "unscheduled";
}

/** Підписи осі малюємо лише на тижневому зрізі — на 30 колонках вони не влізають. */
const WEEKDAY_LABEL_MAX_DAYS = 7;

export interface HabitRangeGridProps {
  habits: Habit[] | null | undefined;
  completions: RoutineState["completions"] | null | undefined;
  skips?: RoutineState["skips"];
  /** Довжина вікна в днях, включно з сьогодні (`RoutineStatsRange.days`). */
  days: number;
  /** Опис вікна для підзаголовка — «останні 30 днів». */
  hint: string;
  /**
   * Клітинки днів. На 90 днях і році вони вужчі за 3 px, тож лишаються лише
   * назва й лічильник, а картину по днях показує `HabitHeatmap`.
   */
  showDots?: boolean;
}

export function HabitRangeGrid({
  habits,
  completions,
  skips,
  days,
  hint,
  showDots = true,
}: HabitRangeGridProps) {
  const [detail, setDetail] = useState<{
    id: string;
    offset: number;
    range: number;
  } | null>(null);
  const dayKey = useDeviceDayKey();
  const rows = useMemo(() => {
    void dayKey;
    // Той самий анкер доби, що й у хітмапі та «Зведенні» (`lib/dayAnchor.ts`),
    // не окрема копія — інакше зріз зсувався б на клітинку при роумінгу.
    const today = anchoredTodayDate();
    const built = buildHabitRangeRows(habits, completions, today, days, {
      // Пара «заморозка минулого + недатований `paused`» — ADR-0079 §3.
      // Вмикається разом із хітмапом, інакше пауза, поставлена сьогодні,
      // вимиває звичку з усього зрізу.
      freezePausedPast: true,
      ...(skips ? { skips } : {}),
    });
    // Від найслабшої; без знаменника порівнювати нічого, такі рядки в кінці.
    const weight = (row: (typeof built)[number]) =>
      row.scheduled > 0 ? row.rate : Number.POSITIVE_INFINITY;
    return [...built].sort((a, b) => {
      const [x, y] = [weight(a), weight(b)];
      return x === y ? 0 : x - y;
    });
  }, [habits, completions, skips, days, dayKey]);

  const habitsById = useMemo(() => {
    const map = new Map<string, Habit>();
    for (const h of habits || []) map.set(h.id, h);
    return map;
  }, [habits]);

  const gridStyle = { gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))` };
  const showWeekdayLabels = showDots && days <= WEEKDAY_LABEL_MAX_DAYS;
  const firstRowCells = rows[0]?.cells;

  // «Не зміг» і пауза пояснюються лише тоді, коли вони є на екрані.
  const states = new Set<DayState>();
  if (showDots) {
    for (const row of rows) {
      const habit = habitsById.get(row.habitId);
      for (const cell of row.cells) states.add(displayState(cell, habit));
    }
  }
  const dotsHint = [
    COPY.dots,
    states.has("skipped") ? COPY.dotSkipped : "",
    states.has("pause") ? COPY.dotPause : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label={M.heading}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <SectionHeading as="h2" size="lg">
          {COPY.byHabit}
        </SectionHeading>
        {rows.length > 1 && (
          <span className="shrink-0 text-style-label text-muted">
            {COPY.weakestFirst}
          </span>
        )}
      </div>
      {showDots && rows.length > 0 && (
        <p className="mt-1 text-style-label text-muted">{dotsHint}</p>
      )}

      {rows.length === 0 ? (
        (habits?.length ?? 0) === 0 ? (
          // data-59/60 (FULL-20261126-ROUTINE-6): без цього «Звичок ще немає.»
          // блимало до «Завантажую з хмари…», а в гостя ще й ~3 с до першого
          // читання локальної бази.
          <RoutineEmptyGate compact>
            <p className="text-style-body text-subtle">{M.emptyNoHabits}</p>
          </RoutineEmptyGate>
        ) : (
          <p className="text-style-body text-subtle">{M.empty}</p>
        )
      ) : (
        <>
          {showWeekdayLabels && firstRowCells && (
            <div
              aria-hidden="true"
              className="mt-3 grid gap-0.5 select-none"
              style={gridStyle}
            >
              {firstRowCells.map((cell) => (
                <span
                  key={cell.dateKey}
                  className="text-center text-style-caption text-subtle"
                >
                  {WEEKDAY_LABELS[cell.weekday] ?? ""}
                </span>
              ))}
            </div>
          )}

          <ul
            className={cn(
              "mt-3",
              showDots ? "space-y-3" : "divide-y divide-line",
            )}
          >
            {rows.map((row) => {
              const habit = habitsById.get(row.habitId);
              const name = habit?.name || M.unnamedHabit;
              // Лічильник цілий; відсоток — з точного `row.rate` (v27).
              const counts = roundedCompletionCounts(
                row.completed,
                row.scheduled,
              );
              // Гнучка звичка («N разів на тиждень»): лише відсоток, бо
              // знаменник дробовий (рішення власника 2026-11-29).
              const percentOnly = habit ? isFlexibleHabit(habit) : false;
              const percent = Math.round(row.rate * 100);
              const summary =
                (row.scheduled === 0
                  ? M.rowSummaryNone.replace("{name}", name)
                  : percentOnly
                    ? M.rowSummaryPercent
                        .replace("{name}", name)
                        .replace("{percent}", String(percent))
                    : M.rowSummary
                        .replace("{name}", name)
                        .replace("{done}", String(counts.completed))
                        .replace("{total}", String(counts.scheduled))) +
                (row.skipped > 0
                  ? M.rowSkippedSuffix.replace("{skipped}", String(row.skipped))
                  : "");
              const open = detail?.id === row.habitId && detail.range === days;
              const offset = open ? detail.offset : 0;
              const end = row.cells.length - offset;
              const start = Math.max(0, end - 7);
              const select = (next: number) =>
                setDetail({ id: row.habitId, offset: next, range: days });
              return (
                <li key={row.habitId} className="flex flex-col gap-1">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => (open ? setDetail(null) : select(0))}
                    className="focus-ring flex min-h-11 w-full flex-col justify-center gap-1.5 rounded-md text-left"
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 text-style-body font-semibold text-text">
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {name}
                        </span>
                      </span>
                      <span className="shrink-0 text-style-label text-muted tabular-nums">
                        {/* Усі заплановані дні заявлені «не зміг»: знаменник
                          порожній, лічити нічого (канон §5). */}
                        {row.scheduled <= 0
                          ? "–"
                          : percentOnly
                            ? `${percent}%`
                            : COPY.ratio
                                .replace("{done}", String(counts.completed))
                                .replace("{total}", String(counts.scheduled))}
                      </span>
                    </span>
                    {showDots && (
                      <span
                        role="img"
                        aria-label={`${summary} · ${hint}`}
                        className="grid gap-0.5"
                        style={gridStyle}
                      >
                        {row.cells.map((cell) => (
                          <span
                            key={cell.dateKey}
                            aria-hidden="true"
                            // Людський підпис, а не сирий день-ключ: у
                            // нативному тултипі стояло «2026-09-01: виконано»
                            // (browser-QA 2026-09-02). `relative: false` — тут
                            // потрібна саме дата: у сітці за 30 днів «сьогодні»
                            // не каже, ПРО ЯКУ клітинку йдеться.
                            title={`${formatDayKeyUk(cell.dateKey, {
                              relative: false,
                            })}: ${CELL_LABEL[displayState(cell, habit)]}`}
                            className={cn(
                              // `max-w-5` + `mx-auto`: колонки — `1fr`, тож на
                              // тижневому зрізі клітинка інакше роздувалась би до
                              // ~44px і рядок ставав стіною блоків (браузерна
                              // перевірка 2026-08-17). Стеля 20px тримає той самий
                              // «дот», що й на 30 днях, і лишає клітинку по центру
                              // своєї колонки — під підписом дня тижня.
                              "aspect-square w-full max-w-5 mx-auto rounded-[3px]",
                              CELL_BG[displayState(cell, habit)],
                            )}
                          />
                        ))}
                      </span>
                    )}
                  </button>
                  {open && (
                    <div className="border-y border-line py-1">
                      {days > 7 && (
                        <div className="flex justify-between text-style-label">
                          <button
                            type="button"
                            className="focus-ring min-h-11 px-2 disabled:text-subtle"
                            disabled={start === 0}
                            onClick={() => select(offset + 7)}
                          >
                            {M.earlier}
                          </button>
                          <button
                            type="button"
                            className="focus-ring min-h-11 px-2 disabled:text-subtle"
                            disabled={!offset}
                            onClick={() => select(offset - 7)}
                          >
                            {M.later}
                          </button>
                        </div>
                      )}
                      <div aria-live="polite">
                        {row.cells.slice(start, end).map((cell) => (
                          <a
                            key={cell.dateKey}
                            className="focus-ring flex min-h-11 max-w-md items-center justify-between gap-2 text-style-label hover:underline"
                            href={`/routine?routineDay=${cell.dateKey}`}
                          >
                            <span>
                              {WEEKDAY_LABELS[cell.weekday]} ·{" "}
                              {formatDayKeyUk(cell.dateKey, {
                                relative: false,
                              })}
                            </span>
                            <span>{CELL_LABEL[displayState(cell, habit)]}</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
