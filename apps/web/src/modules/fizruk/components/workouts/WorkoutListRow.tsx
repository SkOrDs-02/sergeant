/**
 * Status: Active
 *
 * Рядок тренування: назва («Жим штанги та ще 3»), дата, вправи й підходи,
 * праворуч тривалість. Один на «Останні» й «Історію», щоб той самий запис
 * читався однаково. Обʼєм «кг×повт» лишається в самому записі.
 */
import type { Workout } from "@sergeant/fizruk-domain";
import {
  computeWorkoutSummary,
  isLightWorkout,
} from "@sergeant/fizruk-domain/domain";
import { useMemo } from "react";
import { NavRow } from "@shared/components/ui/NavRow";
import { messages } from "@shared/i18n/uk";
import { formatHistoryDate, formatShortDate } from "../../lib/dateFmt";
import {
  joinMetaParts,
  workoutHistoryMetaLines,
  workoutRowTitle,
} from "../../lib/workoutHistoryRow";

type WorkoutItem = ReadonlyArray<unknown>;

export type WorkoutShape = {
  id: string;
  startedAt: string;
  endedAt?: string | null;
  items?: WorkoutItem;
  /** Оцінка витрат; показується довідково, на норму КБЖВ сама не впливає. */
  kcalBurned?: number | undefined;
  note?: string | undefined;
};

export function WorkoutListRow({
  workout,
  onOpen,
  history = false,
}: {
  workout: WorkoutShape;
  onOpen: () => void;
  /** В Історії місяць пишемо повністю, а калорії видно в самому записі. */
  history?: boolean;
}) {
  const full = useMemo(
    () => ({ ...workout, items: workout.items ?? [] }),
    [workout],
  );
  const summary = useMemo(
    () => computeWorkoutSummary(workout as never),
    [workout],
  );
  const lines = useMemo(() => workoutHistoryMetaLines(full as never), [full]);
  // Обʼєм лишається в самому записі: тут рядок відповідає на «що й коли».
  const meta = [
    history
      ? formatHistoryDate(new Date(workout.startedAt))
      : formatShortDate(workout.startedAt),
    lines.secondary.slice(0, 2).join(", "),
    !history && typeof workout.kcalBurned === "number" && workout.kcalBurned > 0
      ? `${workout.kcalBurned} ккал`
      : "",
  ].filter(Boolean);
  const badge = !summary.isFinished
    ? messages.fizruk.workoutHistory.activeBadge
    : // Той самий бейдж, що в історії: легкий запис на дні є, серію не
      // рухає (канон §8, 2026-09-15).
      isLightWorkout(workout as never)
      ? messages.fizruk.workoutHistory.lightBadge
      : null;

  return (
    <NavRow
      onClick={onOpen}
      title={
        <>
          {workoutRowTitle(full as Workout)}
          {badge && (
            <span className="ml-2 inline-block rounded-lg bg-panelHi px-2 py-0.5 text-style-caption font-semibold text-text">
              {badge}
            </span>
          )}
        </>
      }
      caption={
        <>
          {history ? (
            <span className="block text-style-label">
              {joinMetaParts(meta)}
            </span>
          ) : (
            joinMetaParts(meta)
          )}
          {workout.note && (
            <span className="mt-0.5 block line-clamp-2 italic">
              {workout.note}
            </span>
          )}
        </>
      }
      value={lines.primary[0]}
      stackValueWhenNarrow={history}
    />
  );
}
