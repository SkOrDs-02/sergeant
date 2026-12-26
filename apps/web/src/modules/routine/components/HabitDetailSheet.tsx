/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { useMemo, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Button } from "@shared/components/ui/Button";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Sheet } from "@shared/components/ui/Sheet";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { messages } from "@shared/i18n/uk";
import { formatDateFull, formatDayMonth } from "@shared/lib/time/formatDate";
import { isFlexibleHabit, parseDateKey } from "@sergeant/routine-domain";
import { completionNoteKey } from "../lib/completionNoteKey";
import { anchoredTodayKey } from "../lib/dayAnchor";
import {
  deleteHabit,
  loadRoutineState,
  restoreHabit,
  setHabitArchived,
  snapshotHabit,
} from "../lib/routineStorage";
import { RECURRENCE_OPTIONS, WEEKDAY_LABELS } from "../lib/routineConstants";
import { HabitQuickCreateDialog } from "./HabitQuickCreateDialog";
import { HabitMonthCalendar } from "./HabitMonthCalendar";
import { HabitPauseSection } from "./HabitPauseSection";
import { HabitStatsSection } from "./HabitStatsSection";
import { HabitMarksLegend } from "./HabitMarksLegend";
import type { Habit, RoutineState } from "../lib/types";
import { habitActionWarning } from "../lib/habitActionWarning";
import { fillName } from "../lib/fillName";

function todayKey(): string {
  // Делегат на `lib/dayAnchor` — анкер доби routine і його мітка
  // `ROUTINE_DAY_ANCHOR` (яку журнал відміток пише в `day_anchor`)
  // мусять жити в одному файлі, інакше вони знову розійдуться.
  return anchoredTodayKey();
}

/** «21 жовтня», а для іншого року «21 жовтня 2025 р.». */
function habitDateLabel(dateKey: string, today: string): string {
  const date = parseDateKey(dateKey);
  const label =
    dateKey.slice(0, 4) === today.slice(0, 4)
      ? formatDayMonth(date)
      : formatDateFull(date);
  return label || dateKey;
}

export interface HabitDetailSheetProps {
  habitId: string;
  routine: RoutineState;
  onClose: () => void;
  /**
   * When provided, the details sheet exposes desktop-reachable
   * «Редагувати» / «Видалити» actions in its footer. Editing reuses the
   * shared `HabitQuickCreateDialog` in edit mode; deleting goes through a
   * `ConfirmDialog` + undo-toast, mirroring the settings surface so the
   * destructive flow stays identical everywhere. Without it the sheet
   * renders read-only (callers that only show stats can omit it).
   */
  setRoutine?: Dispatch<SetStateAction<RoutineState>>;
  /** Поле нотатки до відмітки дня, з якого відкрито аркуш (тап по рядку). */
  dayNote?: ReactNode;
  /** Куди повернути фокус, коли рядок, що відкрив аркуш, зник зі списку. */
  returnFocusFallback?: (() => HTMLElement | null) | undefined;
}

interface NoteEntry {
  date: string;
  text: string;
}

export function HabitDetailSheet({
  habitId,
  routine,
  onClose,
  setRoutine,
  dayNote,
  returnFocusFallback,
}: HabitDetailSheetProps) {
  const toast = useToast();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Habit | null>(null);
  const foundHabit = routine.habits.find((h) => h.id === habitId);
  // Harness/product hardening (2026-08-04, CI critical-lane audit): the
  // sync engine can refresh `routine` from a still-catching-up SQLite read
  // (`refreshCachesAfterPull` → `refreshSqliteRoutineState`) while a
  // just-created habit's own dual-write hasn't landed locally yet — for one
  // or more renders `routine.habits` transiently omits it. Without a
  // bridge, `!habit` below unmounts this whole sheet (footer buttons
  // included), which is exactly the "resolved, then detached from the DOM,
  // retrying" loop the routine critical-flow lane hit on the footer
  // «Редагувати» button. Bridging to the last good value for the SAME
  // habitId rides out the blip. A remote deletion can also leave a stale
  // sheet open, so check the live state again before destructive actions.
  const [lastGoodHabit, setLastGoodHabit] = useState<Habit | null>(
    foundHabit ?? null,
  );
  if (foundHabit && foundHabit !== lastGoodHabit) {
    setLastGoodHabit(foundHabit);
  }
  const habit =
    foundHabit ?? (lastGoodHabit?.id === habitId ? lastGoodHabit : null);
  const completions = useMemo(
    () => routine.completions[habitId] || [],
    [routine.completions, habitId],
  );
  const tk = todayKey();

  const tag = useMemo<string[]>(() => {
    if (!habit) return [];
    const ids = habit.tagIds || [];
    return ids
      .map((id) => routine.tags.find((t) => t.id === id)?.name)
      .filter((n): n is string => Boolean(n));
  }, [habit, routine.tags]);

  const category = useMemo(() => {
    if (!habit?.categoryId) return null;
    return (
      routine.categories.find((c) => c.id === habit.categoryId)?.name || null
    );
  }, [habit, routine.categories]);

  const recLabel = habit
    ? RECURRENCE_OPTIONS.find((o) => o.value === (habit.recurrence || "daily"))
        ?.label || ""
    : "";

  const notes = useMemo<NoteEntry[]>(() => {
    const notesObj = routine.completionNotes || {};
    const items: NoteEntry[] = [];
    const sorted = [...completions].sort().reverse();
    for (const dk of sorted) {
      const k = completionNoteKey(habitId, dk);
      if (notesObj[k]) {
        items.push({ date: dk, text: notesObj[k] });
      }
      if (items.length >= 10) break;
    }
    return items;
  }, [completions, routine.completionNotes, habitId]);

  if (!habit) return null;

  const habitName = habit.name;
  const cue = routine.prefs[`habitCue:${habit.id}`];
  const canMutate = typeof setRoutine === "function";
  const isOnce = (habit.recurrence || "daily") === "once";

  const handleConfirmDelete = () => {
    if (!confirmDelete || confirmDelete.id !== habitId) return;
    if (!setRoutine) return;
    // Знімок і видалення з живого сховища в обробнику (не в updater-і
    // `setRoutine`): див. `RoutineHabitsPanel` і ревʼю 2026-11-29, P7.
    const base = loadRoutineState();
    const warning = habitActionWarning(base, confirmDelete);
    if (warning) {
      setConfirmDelete(null);
      toast.warning(warning);
      onClose();
      return;
    }
    const snapshot = snapshotHabit(base, habitId);
    setRoutine(deleteHabit(base, habitId));
    setConfirmDelete(null);
    if (snapshot) {
      showUndoToast(toast, {
        msg: `Видалено звичку «${habitName}»`,
        onUndo: () => setRoutine(restoreHabit(loadRoutineState(), snapshot)),
      });
    }
    onClose();
  };

  // Архівування живе тут з 2026-08-03: раніше єдиним входом був список у
  // Налаштуваннях, тож користувач, що відкрив звичку з календаря, мав
  // вибір «видалити або нічого» — і видаляв разом з історією відміток.
  const handleToggleArchived = () => {
    if (!setRoutine) return;
    const base = loadRoutineState();
    const warning = habitActionWarning(base, habit);
    if (warning) {
      toast.warning(warning);
      onClose();
      return;
    }
    const nextArchived = !habit.archived;
    setRoutine(setHabitArchived(base, habitId, nextArchived));
    showUndoToast(toast, {
      msg: fillName(
        nextArchived
          ? messages.routine.habitsTab.archived
          : messages.routine.habitsTab.restored,
        habitName,
      ),
      onUndo: () =>
        setRoutine(
          setHabitArchived(loadRoutineState(), habitId, !nextArchived),
        ),
    });
    if (nextArchived) onClose();
  };

  const footer = canMutate ? (
    <div className="flex flex-col gap-1">
      <Button
        tone="neutral"
        type="button"
        variant="outline"
        className="w-full"
        onClick={() => setEditOpen(true)}
      >
        {messages.actions.edit}
      </Button>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="text"
          className="flex-1"
          onClick={handleToggleArchived}
        >
          {habit.archived
            ? messages.routine.habitsTab.restoreAction
            : messages.routine.habitsTab.archiveAction}
        </Button>
        <Button
          type="button"
          variant="text"
          className="flex-1 text-danger-strong hover:text-danger-strong dark:text-danger dark:hover:text-danger"
          onClick={() => setConfirmDelete(habit)}
        >
          {messages.actions.delete}
        </Button>
      </div>
    </div>
  ) : undefined;

  const schedule = [
    recLabel,
    habit.recurrence === "weekly" && habit.weekdays?.length
      ? habit.weekdays.map((i) => WEEKDAY_LABELS[i]).join(", ")
      : "",
    habit.startDate
      ? `${habit.endDate || !isOnce ? "з " : ""}${habitDateLabel(habit.startDate, tk)}`
      : "",
    habit.endDate ? `до ${habitDateLabel(habit.endDate, tk)}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  // «Щодня з 21 жовтня · 08:00 · Здоровʼя»: один рядок під назвою.
  const summary = [schedule, habit.timeOfDay, ...tag, category]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <Sheet
        open={!editOpen}
        onClose={onClose}
        title={
          <span className="flex items-center gap-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {habit.name}
            </span>
          </span>
        }
        description={summary}
        footer={footer}
        panelClassName="routine-sheet max-w-4xl"
        zIndex={200}
        returnFocusFallback={returnFocusFallback}
      >
        {typeof cue === "string" && cue && (
          <p className="mb-3 text-style-body text-text [overflow-wrap:anywhere]">
            {cue} · {habitName}
          </p>
        )}
        {dayNote && <div className="mb-5">{dayNote}</div>}
        <HabitStatsSection
          habit={habit}
          completions={completions}
          todayKey={tk}
          skips={routine.skips?.[habitId]}
          isOnce={isOnce}
        />

        <HabitMonthCalendar
          habit={habit}
          completions={completions}
          todayKey={tk}
          skips={routine.skips?.[habitId]}
        />

        {setRoutine && (
          <HabitPauseSection
            habit={habit}
            todayKey={tk}
            setRoutine={setRoutine}
            completedDays={routine.completions[habit.id] ?? []}
          />
        )}

        <HabitMarksLegend flexible={isFlexibleHabit(habit)} />

        {notes.length > 0 && (
          <section className="mt-6" aria-label="Нотатки">
            <SectionHeading as="h3" size="lg" className="mb-3">
              Останні нотатки
            </SectionHeading>
            <ul className="space-y-1.5">
              {notes.map((n) => (
                <li
                  key={n.date}
                  className="text-style-label border-b border-line py-2"
                >
                  <span className="text-subtle">
                    {habitDateLabel(n.date, tk)}:
                  </span>{" "}
                  <span className="text-text">{n.text}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </Sheet>
      {canMutate && setRoutine && (
        <HabitQuickCreateDialog
          open={editOpen}
          routine={routine}
          setRoutine={setRoutine}
          onClose={() => setEditOpen(false)}
          editingId={habitId}
        />
      )}
      <ConfirmDialog
        open={confirmDelete?.id === habitId}
        title={`Видалити звичку «${confirmDelete?.name ?? habitName}»?`}
        description={messages.routine.habitsTab.deleteDetailDescription}
        confirmLabel={messages.actions.delete}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </>
  );
}
