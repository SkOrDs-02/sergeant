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
import { useCallback, useMemo } from "react";
import { VirtualList } from "@shared/components/ui/VirtualList";
import { ModuleEmptyState } from "@shared/components/ui/EmptyState";
import { SwipeToAction } from "@shared/components/ui/SwipeToAction";
import { Card } from "@shared/components/ui/Card";
import { Badge } from "@shared/components/ui/Badge";
import { useToast } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import { isLightWorkout, type Workout } from "@sergeant/fizruk-domain";
import { deleteWorkoutWithUndo } from "../../lib/deleteWorkoutWithUndo";
import {
  joinMetaParts,
  workoutHistoryMetaLines,
  workoutHistoryTitle,
} from "../../lib/workoutHistoryRow";
import { formatShortDate } from "../../lib/dateFmt";
import { workoutWeekHeaders } from "../../lib/workoutWeekHeaders";

export interface WorkoutHistoryListProps {
  singleDay?: boolean;
  workouts: readonly Workout[];
  deleteWorkout: (id: string) => void;
  restoreWorkout: (workout: Workout) => void;
  /** Navigates to `/fizruk/workout/<id>` (route-owned single-workout view). */
  onOpenWorkout: (id: string) => void;
  /** Routes the empty state to the canonical Workouts start surface. */
  onStartWorkout?: () => void;
}

interface WorkoutRowProps {
  w: Workout;
  onOpen: () => void;
}

// Рядок: назва (до двох рядків), підрядок (на 360px часто теж у два рядки) і
// відступи. A row with a `note` grows a second, italic, line-clamp(2) caption
// line below — see `JOURNAL_ITEM_NOTE_EXTRA`. Рядок, що відкриває тиждень,
// ще й несе підзаголовок над собою (`JOURNAL_WEEK_HEADER_EXTRA`).
const JOURNAL_ITEM_HEIGHT = 92;
const JOURNAL_ITEM_NOTE_EXTRA = 36;
const JOURNAL_WEEK_HEADER_EXTRA = 32;
// Висоту контейнера НЕ задаємо сумою оцінок: оцінка 92 більша за фактичний
// рядок на 360px, і під списком лишався порожній відступ у висоту рядка.
// Контейнер росте за виміряним вмістом і впирається в цю стелю (10 рядків).
const MAX_JOURNAL_HEIGHT = JOURNAL_ITEM_HEIGHT * 10;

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

function WorkoutRow({ w, onOpen }: WorkoutRowProps) {
  const copy = messages.fizruk.workoutHistory;
  // At most one unfinished workout can exist at a time (the "one active
  // workout" invariant enforced by `requestWorkoutStart`'s conflict
  // dialog), so any non-ended row here unambiguously *is* the active
  // session — no separate "draft" state to disambiguate.
  const isEnded = Boolean(w.endedAt);
  const lines = workoutHistoryMetaLines(w);
  const firstLine = joinMetaParts([
    formatShortDate(w.startedAt),
    ...lines.primary,
  ]);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full min-h-[44px] text-left px-4 py-3 border-b border-line last:border-0 hover:bg-panelHi transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-inset"
    >
      <div className="flex items-start justify-between gap-3">
        {/* Назва переноситься до двох рядків; повний текст лишається в DOM,
            тож окремого aria-label не треба (line-clamp лише візуальний). */}
        <div className="min-w-0 flex-1">
          <div className="text-style-label text-text line-clamp-2 break-words">
            {workoutHistoryTitle(w)}
          </div>
          {/* Обʼєм «кг×повт» стоїть останнім у підрядку, так само приглушений:
              контекст, не досягнення (канон §2). Число вправ — як плитка
              підсумку, «1 з 2 вправ» (рішення 2026-11-19). */}
          <div className="text-style-caption text-subtle mt-0.5 break-words">
            {firstLine}
          </div>
          {lines.secondary.length > 0 ? (
            <div className="text-style-caption text-subtle break-words">
              {joinMetaParts(lines.secondary)}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {/* «легке» стоїть ПОРУЧ із «Завершене», не замість: запис і
              завершений, і легкий — це два факти, і другий пояснює, чому
              серія на цьому дні не зросла (канон §8, 2026-09-15). */}
          {isEnded && isLightWorkout(w) ? (
            <Badge variant="neutral" tone="outline">
              {copy.lightBadge}
            </Badge>
          ) : null}
          {isEnded ? (
            <span className="sr-only">{copy.endedBadge}</span>
          ) : (
            <Badge variant="fizruk">{copy.activeBadge}</Badge>
          )}
        </div>
      </div>
      {w.note && (
        <div className="text-style-caption text-subtle mt-1 italic line-clamp-2">
          {w.note}
        </div>
      )}
    </button>
  );
}

export function WorkoutHistoryList({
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

  return (
    <Card padding="none" className="overflow-hidden">
      {workoutList.length === 0 && singleDay && (
        <p className="p-4 text-style-body">
          {messages.fizruk.historyDay.noWorkouts}
        </p>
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
          style={{ maxHeight: MAX_JOURNAL_HEIGHT }}
          estimateSize={(index) =>
            estimateJournalRowHeight(workoutList[index], weekHeaders)
          }
          getItemKey={(_, w) => w.id}
        >
          {(w) => (
            <>
              {weekHeaders.has(w.id) ? (
                <div className="px-4 py-2 text-style-caption text-subtle bg-panel border-b border-line">
                  {weekHeaders.get(w.id)}
                </div>
              ) : null}
              <SwipeToAction
                onSwipeLeft={
                  !w.endedAt ? undefined : () => handleSwipeDelete(w.id)
                }
                rightLabel={messages.actions.delete}
                rightColor="bg-danger-strong"
              >
                <WorkoutRow w={w} onOpen={() => onOpenWorkout(w.id)} />
              </SwipeToAction>
            </>
          )}
        </VirtualList>
      )}
    </Card>
  );
}
