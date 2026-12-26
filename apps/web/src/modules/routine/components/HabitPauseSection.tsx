/**
 * Last validated: 2026-08-03
 * Status: Active
 *
 * Планована пауза наперед (канон `routine.md` §4).
 *
 * AI-CONTEXT: це НЕ той самий механізм, що легасі-прапор `Habit.paused`.
 * Прапор недатований, тож він або переписує всю історію, або (з `pausedFrom`)
 * вгадує «сьогодні» — саме про це аудит E-3: «60-денний стрік обнулився після
 * дії, яку всі три колонки вважали safe». Інтервал знає обидві межі, тому
 * заявлена наперед відпустка не ламає серію і не переписує минулий heatmap.
 */
import { useId, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { DateField } from "@shared/components/ui/DateField";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { messages } from "@shared/i18n/uk";
import type { Dispatch, SetStateAction } from "react";
import {
  loadRoutineState,
  pauseHabitBetween,
  resumeHabitFrom,
} from "../lib/routineStorage";
import { dateKeyFromDate, parseDateKey } from "../lib/hubCalendarAggregate";
import { addDays } from "../lib/weekUtils";
import type { Habit, RoutineState } from "../lib/types";

export interface HabitPauseSectionProps {
  habit: Habit;
  /** Київський день «сьогодні» — межа, від якої пропонуємо паузу. */
  todayKey: string;
  setRoutine: Dispatch<SetStateAction<RoutineState>>;
  /**
   * Дні, у які звичку вже виконано. Необовʼязково: без пропа читаємо зі
   * сховища (див. `useDoneDays`).
   */
  completedDays?: readonly string[] | undefined;
}

// Підказка, а не блокування: людина вправі поставити паузу на день із
// відміткою, але має знати, що цей день у серію не піде.
const RANGE_ERROR = "Дата «По» має бути не раніше за «З».";
const DONE_IN_PAUSE_HINT =
  "У цих днях уже є відмітки: виконані дні в межах паузи в серію не йдуть.";

/** Захисне читання зі сховища: збій читання не повинен ламати аркуш. */
function readDoneDays(habitId: string): readonly string[] {
  try {
    return loadRoutineState().completions[habitId] ?? [];
  } catch {
    return [];
  }
}

function nextDayKey(dateKey: string): string {
  return dateKeyFromDate(addDays(parseDateKey(dateKey), 1));
}

function formatUk(dateKey: string): string {
  const [y, m, d] = dateKey.split("-");
  return `${d}.${m}.${y}`;
}

function rangeLabel(iv: { from: string; to: string | null }): string {
  return iv.to === null
    ? `${messages.routinePause.fromShort} ${formatUk(iv.from)}`
    : `${formatUk(iv.from)} – ${formatUk(iv.to)}`;
}

export function HabitPauseSection({
  habit,
  todayKey,
  setRoutine,
  completedDays,
}: HabitPauseSectionProps) {
  const done = completedDays ?? readDoneDays(habit.id);
  // AI-CONTEXT: «від сьогодні» викидає з серії вже виконаний сьогоднішній
  // день (три виконання → серія 2). Якщо сьогодні звичку вже відмічено,
  // пропонуємо стартувати паузу завтра.
  // Завтра, що виходить за кінець звички, не пропонуємо: лишаємо «сьогодні».
  const [from, setFrom] = useState(() => {
    if (!done.includes(todayKey)) return todayKey;
    const tomorrow = nextDayKey(todayKey);
    return habit.endDate && tomorrow > habit.endDate ? todayKey : tomorrow;
  });
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const fromId = useId();
  const toId = useId();

  const intervals = habit.pauseIntervals || [];
  // Активна саме та пауза, що накриває сьогодні — решта історична.
  const active = intervals.find(
    (iv) => todayKey >= iv.from && (iv.to === null || todayKey <= iv.to),
  );
  const rangeInvalid = Boolean(from && to && to < from);
  // Відкрита пауза (без «По») накриває всі дні від «З» (відмітки з майбутнього
  // не бувають, тож фактично це «від З до сьогодні»).
  const pauseEnd = to || (from > todayKey ? from : todayKey);
  const doneInPause =
    from !== "" &&
    !rangeInvalid &&
    done.some((d) => d >= from && d <= pauseEnd);
  const planned = intervals.filter((iv) => iv.from > todayKey);

  const declare = () => {
    if (!from || rangeInvalid) return;
    setRoutine(
      pauseHabitBetween(loadRoutineState(), habit.id, from, to || null),
    );
    // Порожня форма після запису: повторний тап по видимих датах без «По»
    // розтягнув би щойно заявлену паузу до безстрокової.
    setFrom("");
    setTo("");
  };

  // Пауза, що ще не почалась, прибирається цілком (`applyResumeHabitFrom`).
  const cancelPlanned = (fromKey: string) =>
    setRoutine(resumeHabitFrom(loadRoutineState(), habit.id, fromKey));

  const t = messages.routinePause;
  const activeLabel = active
    ? active.to === null
      ? `${t.activeOpenPrefix} ${formatUk(active.from)}`
      : `${t.activePrefix} ${formatUk(active.from)} – ${formatUk(active.to)}`
    : "";

  const plannedLabel = planned[0]
    ? `${t.plannedPrefix} ${rangeLabel(planned[0])}`
    : "";

  return (
    <DisclosureRow
      title={t.heading}
      caption={activeLabel || plannedLabel || t.rowHint}
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      {active ? (
        <div className="space-y-3">
          <p className="text-style-label text-subtle mt-0.5">{t.activeHint}</p>
          <Button
            tone="neutral"
            type="button"
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={() =>
              setRoutine(
                resumeHabitFrom(loadRoutineState(), habit.id, todayKey),
              )
            }
          >
            {t.resumeToday}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-style-label text-muted mb-2">{t.hint}</p>
          <div
            role="group"
            aria-label={t.heading}
            className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2"
          >
            <DateField
              id={fromId}
              label={t.fromLabel}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="routine-touch-field"
            />
            <DateField
              id={toId}
              label={t.toLabel}
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
              className="routine-touch-field"
            />
          </div>
          {rangeInvalid && (
            <p role="alert" className="text-style-label text-danger-strong">
              {RANGE_ERROR}
            </p>
          )}
          {doneInPause && (
            <p role="status" className="text-style-label text-subtle">
              {DONE_IN_PAUSE_HINT}
            </p>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            tone="neutral"
            className="mt-2 w-full sm:w-auto"
            disabled={!from || rangeInvalid}
            onClick={declare}
          >
            {t.declare}
          </Button>
        </div>
      )}

      {planned.length > 0 && (
        <ul className="mt-2 divide-y divide-line">
          {planned.map((iv) => (
            <li
              key={iv.from}
              className="flex min-h-11 items-center justify-between gap-3"
            >
              <span className="min-w-0 text-style-label text-text">
                {/* Без активної паузи «Заплановано» вже каже підпис рядка. */}
                {active
                  ? `${t.plannedPrefix} ${rangeLabel(iv)}`
                  : rangeLabel(iv)}
              </span>
              <Button
                type="button"
                variant="text"
                className="-mr-2 shrink-0"
                aria-label={`${t.cancelPlanned}: ${rangeLabel(iv)}`}
                onClick={() => cancelPlanned(iv.from)}
              >
                {t.cancelPlanned}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </DisclosureRow>
  );
}
