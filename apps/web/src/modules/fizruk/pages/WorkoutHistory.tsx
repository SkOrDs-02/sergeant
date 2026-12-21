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
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
        {/* PR-Z7: власної стрілки тут більше немає. Вона малювалась поруч із
            парою «Назад» + «На хаб» із шапки модуля — три виходи на одному
            екрані. Тепер вихід один і живе в `FizrukHeader` (контекстний
            back для `history` веде на Огляд). */}
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <h1 className="text-style-headline text-text">{copy.title}</h1>
            <p className="text-style-caption text-subtle mt-0.5">
              {evidenceDate &&
                formatShortDayKey(evidenceDate) + (loaded ? " · " : "")}
              {loaded && (
                <>
                  {copy.subtitlePrefix} {finishedCount}
                </>
              )}
            </p>
          </div>
        </div>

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
          <WorkoutHistoryList
            singleDay={!!evidenceDate}
            workouts={visible}
            deleteWorkout={deleteWorkout}
            restoreWorkout={restoreWorkout}
            onOpenWorkout={(id) => onNavigate(buildFizrukPath("workout", id))}
            onStartWorkout={() => onNavigate("workouts")}
          />
        )}
      </div>
    </div>
  );
}
