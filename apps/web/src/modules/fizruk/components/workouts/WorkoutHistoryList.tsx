/**
 * Last validated: 2026-08-08
 * Status: Active
 *
 * Full workout list for the dedicated `/fizruk/history` route (03-A).
 * Extracted out of `WorkoutJournalSection.tsx`, which used to render this
 * same card as the `!activeOnly` branch of `view === "log"` on the
 * `/fizruk/workouts` URL — a second, URL-invisible path into the journal
 * that duplicated the home page's "+ Нове" / "Шаблони" start-CTAs
 * (page-audit item 03). This component intentionally carries **no**
 * start-CTA of its own: starting a session lives only on `WorkoutsHome`.
 * Each row navigates to the route-owned single-workout view
 * (`/fizruk/workout/<id>`, `WorkoutJournalSection`) instead of toggling a
 * local selection. The empty state may route to the canonical Workouts
 * home; it does not start a session in place.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { VirtualList } from "@shared/components/ui/VirtualList";
import {
  FirstCloudPullGate,
  ModuleEmptyState,
} from "@shared/components/ui/EmptyState";
import { SwipeToAction } from "@shared/components/ui/SwipeToAction";
import { useToast } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import type { Workout } from "@sergeant/fizruk-domain";
import { deleteWorkoutWithUndo } from "../../lib/deleteWorkoutWithUndo";
import { WorkoutListRow } from "./WorkoutListRow";
import { workoutWeekHeaders } from "../../lib/workoutWeekHeaders";

export interface WorkoutHistoryListProps {
  scrollElement?: HTMLElement;
  singleDay?: boolean;
  workouts: readonly Workout[];
  deleteWorkout: (id: string) => void;
  restoreWorkout: (workout: Workout) => void;
  /** Navigates to `/fizruk/workout/<id>` (route-owned single-workout view). */
  onOpenWorkout: (id: string) => void;
  /** Routes the empty state to the canonical Workouts start surface. */
  onStartWorkout?: () => void;
}

// Рядок: назва (до двох рядків), підрядок (на 360px часто теж у два рядки) і
// відступи. A row with a `note` grows a second, italic, line-clamp(2) caption
// line below — see `JOURNAL_ITEM_NOTE_EXTRA`. Рядок, що відкриває тиждень,
// ще й несе підзаголовок над собою (`JOURNAL_WEEK_HEADER_EXTRA`).
const JOURNAL_ITEM_HEIGHT = 64;
const JOURNAL_ITEM_NOTE_EXTRA = 36;
const JOURNAL_WEEK_HEADER_EXTRA = 46;
function estimateJournalRowHeight(
  w: Workout | undefined,
  weekHeaders?: ReadonlyMap<string, string>,
): number {
  if (!w) return JOURNAL_ITEM_HEIGHT;
  return (
    JOURNAL_ITEM_HEIGHT +
    (w.note ? JOURNAL_ITEM_NOTE_EXTRA : 0) +
    (weekHeaders?.has(w.id) ? JOURNAL_WEEK_HEADER_EXTRA : 0)
  );
}

export function WorkoutHistoryList({
  scrollElement,
  singleDay,
  workouts,
  deleteWorkout,
  restoreWorkout,
  onOpenWorkout,
  onStartWorkout,
}: WorkoutHistoryListProps) {
  const toast = useToast();
  const copy = messages.fizruk.workoutHistory;
  const workoutList = useMemo(() => workouts || [], [workouts]);

  const handleSwipeDelete = useCallback(
    (id: string) => {
      const snapshot = (workouts || []).find((w) => w.id === id);
      if (!snapshot) return;
      deleteWorkoutWithUndo({
        toast,
        workout: snapshot,
        deleteWorkout,
        restoreWorkout,
      });
    },
    [workouts, deleteWorkout, restoreWorkout, toast],
  );

  const weekHeaders = useMemo(
    () =>
      singleDay ? new Map<string, string>() : workoutWeekHeaders(workoutList),
    [workoutList, singleDay],
  );

  // У попередньому записі браузера зберігаємо тренування і його місце на екрані.
  // Новий вхід в Історію отримує власний запис, без цього маркера.
  const [saved] = useState(
    () =>
      window.history.state?.fizrukHistoryRow as
        | { id: string; top: number; next?: string; previous?: string }
        | undefined,
  );
  // Перший знімок після «Назад» інколи ще містить видалене тренування.
  // Визначаємо ціль знову, коли надходить оновлений список.
  const anchor = useMemo(() => {
    if (!saved || !Number.isFinite(saved.top)) return;
    // Після видалення повертаємось до сусіда, навіть якщо порядок змінився.
    let index = workoutList.findIndex((w) => w.id === saved.id);
    if (index < 0 && saved.next)
      index = workoutList.findIndex((w) => w.id === saved.next);
    if (index < 0 && saved.previous)
      index = workoutList.findIndex((w) => w.id === saved.previous);
    if (index < 0) return;
    // Рядка може ще не бути в DOM. Спершу наближаємо вікно до нього.
    let offset = 0;
    for (let i = 0; i < index; i++)
      offset += estimateJournalRowHeight(workoutList[i], weekHeaders);
    return {
      id: workoutList[index]?.id,
      top: saved.top,
      offset: Math.max(0, offset - saved.top),
    };
  }, [saved, workoutList, weekHeaders]);
  const restored = useRef<string | null>(null);
  const restore = useCallback(
    (node: HTMLDivElement | null) => {
      if (
        !node ||
        !anchor?.id ||
        !scrollElement ||
        restored.current === anchor.id
      )
        return;
      const target = anchor.id;
      const button = node.querySelector("button");
      if (!button) return;
      const frame = requestAnimationFrame(() => {
        if (!button.isConnected || restored.current === target) return;
        // Дозволяємо один перехід з видаленого рядка на сусіда.
        // Фокус після явного «Повернути» обробляє deleteWorkoutWithUndo.
        if (
          restored.current &&
          (restored.current !== saved?.id ||
            document.activeElement !== document.body)
        )
          return;
        // Після повернення людина могла вже прокрутити список вручну.
        if (!restored.current) {
          const top = Math.min(
            anchor.top,
            scrollElement.clientHeight - button.offsetHeight,
          );
          scrollElement.scrollTop +=
            button.getBoundingClientRect().top -
            scrollElement.getBoundingClientRect().top -
            Math.max(0, top);
        }
        restored.current = target;
        button.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(frame);
    },
    [anchor, scrollElement, saved],
  );

  function openWorkout(id: string, index: number) {
    const row = scrollElement?.querySelector<HTMLElement>(
      `[data-workout-row="${index}"]`,
    );
    if (scrollElement && row) {
      const top =
        row.getBoundingClientRect().top -
        scrollElement.getBoundingClientRect().top;
      try {
        window.history.replaceState(
          {
            ...window.history.state,
            fizrukHistoryRow: {
              id,
              top,
              next: workoutList[index + 1]?.id,
              previous: workoutList[index - 1]?.id,
            },
          },
          "",
        );
      } catch {
        // Обмеження History API не має блокувати відкриття запису.
      }
    }
    onOpenWorkout(id);
  }

  return (
    <div data-workout-history="">
      {workoutList.length === 0 && singleDay && (
        <FirstCloudPullGate compact>
          <p className="py-4 text-style-body">
            {messages.fizruk.historyDay.noWorkouts}
          </p>
        </FirstCloudPullGate>
      )}
      {!singleDay && workoutList.length === 0 && (
        <ModuleEmptyState
          module="fizruk"
          variant="compact"
          title={copy.emptyTitle}
          description={copy.emptyDescription}
          {...(onStartWorkout ? { onAction: onStartWorkout } : {})}
          actionLabel={copy.startCta}
          className="px-5"
        />
      )}

      {workoutList.length > 0 && (
        <VirtualList
          items={workoutList}
          scrollElement={scrollElement ?? null}
          initialOffset={anchor?.offset ?? 0}
          estimateSize={(index) =>
            estimateJournalRowHeight(workoutList[index], weekHeaders)
          }
          getItemKey={(_, w) => w.id}
        >
          {(w, index) => (
            <>
              {weekHeaders.has(w.id) ? (
                <h2 className="pb-1 pt-5 text-style-body font-semibold text-text">
                  {weekHeaders.get(w.id)}
                </h2>
              ) : null}
              <div className="border-b border-line">
                <SwipeToAction
                  onSwipeLeft={
                    !w.endedAt ? undefined : () => handleSwipeDelete(w.id)
                  }
                  rightLabel={messages.actions.delete}
                  rightColor="bg-danger-strong"
                >
                  <div
                    className="bg-bg"
                    data-workout-row={index}
                    data-history-workout-id={w.id}
                    ref={anchor?.id === w.id ? restore : undefined}
                  >
                    <WorkoutListRow
                      workout={w}
                      history
                      onOpen={() => openWorkout(w.id, index)}
                    />
                  </div>
                </SwipeToAction>
              </div>
            </>
          )}
        </VirtualList>
      )}
    </div>
  );
}
