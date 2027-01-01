import { useState } from "react";
import { WorkoutReadError } from "../components/workouts/WorkoutReadError";
import { formatShortDayKey } from "../lib/dateFmt";
import { entriesForDay } from "../lib/evidenceDay";
/**
 * Last validated: 2026-08-08
 * Status: Active
 *
 * Dedicated history route (`/fizruk/history`, 03-A). Previously "Всі →"
 * on the Workouts home opened a second, URL-invisible "Журнал" view on
 * the same `/fizruk/workouts` path (`view === "log"` in `Workouts.tsx`)
 * with its own "+ Нове" / "Шаблони" start-CTAs — a second start path
 * parallel to the home's «Почати тренування», and one whose
 * state (an in-memory `view`, not the URL) did not survive a refresh.
 * This page owns its own URL. Its empty-state action routes to
 * `WorkoutsHome`, which remains the only surface that starts a session.
 */
import { FizrukHeaderAction } from "../shell/headerActionSlot";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { messages } from "@shared/i18n/uk";
import { useWorkouts } from "../hooks/useWorkouts";
import { buildFizrukPath } from "../lib/fizrukRouter";
import { WorkoutHistoryList } from "../components/workouts/WorkoutHistoryList";

export interface WorkoutHistoryProps {
  evidenceDate?: string | undefined;
  onNavigate: (target: string) => void;
}

export function WorkoutHistory({
  onNavigate,
  evidenceDate,
}: WorkoutHistoryProps) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const { workouts, readFailed, loaded, deleteWorkout, restoreWorkout } =
    useWorkouts();
  if (readFailed)
    return <WorkoutReadError onBack={() => onNavigate("workouts")} />;
  const copy = messages.fizruk.workoutHistory;
  const visible = evidenceDate
    ? entriesForDay(workouts, evidenceDate, (w) => w.startedAt)
    : workouts;
  const finishedCount = visible.filter((w) => w.endedAt).length;

  return (
    <div ref={setViewport} className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad">
        <h1 className="sr-only">{copy.title}</h1>
        {/* Назва й вихід живуть у шапці модуля; поруч із нею кількість. */}
        {loaded && finishedCount > 0 && (
          <FizrukHeaderAction>
            <span
              className="px-2 text-style-label text-muted tabular-nums"
              aria-label={`${copy.subtitlePrefix} ${finishedCount}`}
              role="img"
            >
              {finishedCount}
            </span>
          </FizrukHeaderAction>
        )}
        {evidenceDate && (
          <p className="text-style-label text-muted">
            {formatShortDayKey(evidenceDate)}
          </p>
        )}

        {!loaded ? (
          <div
            className="space-y-3"
            role="status"
            aria-live="polite"
            aria-label={messages.loadingActions.loadingWorkouts}
          >
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : (
          viewport && (
            <WorkoutHistoryList
              scrollElement={viewport}
              singleDay={!!evidenceDate}
              workouts={visible}
              deleteWorkout={deleteWorkout}
              restoreWorkout={restoreWorkout}
              onOpenWorkout={(id) => onNavigate(buildFizrukPath("workout", id))}
              onStartWorkout={() => onNavigate("workouts")}
            />
          )
        )}
      </div>
    </div>
  );
}
