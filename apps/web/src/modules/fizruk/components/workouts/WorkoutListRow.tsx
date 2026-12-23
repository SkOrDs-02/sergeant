/**
 * Status: Active
 *
 * Рядок тренування: назва («Жим штанги та ще 3»), дата, вправи й підходи,
 * праворуч тривалість. Один на «Останні» й «Історію», щоб той самий запис
 * читався однаково. Обʼєм «кг×повт» лишається в самому записі.
 */
import {
  type Workout,
  deriveWorkoutTitle,
  isWorkingSet,
} from "@sergeant/fizruk-domain";
import {
  computeWorkoutSummary,
  isLightWorkout,
} from "@sergeant/fizruk-domain/domain";
import { useMemo } from "react";
import { NavRow } from "@shared/components/ui/NavRow";
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { formatShortDate } from "../../lib/dateFmt";
import {
  joinMetaParts,
  workoutHistoryMetaLines,
  workoutHistoryTitle,
} from "../../lib/workoutHistoryRow";

const t = fizrukPagesMessages.workouts;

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
  showKcal = true,
}: {
  workout: WorkoutShape;
  onOpen: () => void;
  /** У довгій історії рядок коротший, витрати видно в записі. */
  showKcal?: boolean;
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
  const saved = full as Workout;
  const title = workoutHistoryTitle(saved);
  const completed = saved.items.filter((item) =>
    item.sets?.some((set) => isWorkingSet(set, item)),
  );
  const named = (completed.length ? completed : saved.items)
    .map((item) => item.nameUk?.trim())
    .filter(Boolean);
  const first =
    deriveWorkoutTitle(saved)?.source === "exercises" ? named[0] : null;
  // Одна повторена назва нічого не додає, як і в `deriveWorkoutTitle`.
  const rest =
    first && new Set(named).size > 1 && title.startsWith(first)
      ? named.length - 1
      : 0;
  // Обʼєм лишається в самому записі: тут рядок відповідає на «що й коли».
  const meta = [
    formatShortDate(workout.startedAt),
    lines.secondary.slice(0, 2).join(", "),
    showKcal && typeof workout.kcalBurned === "number" && workout.kcalBurned > 0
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
          {rest > 0 ? `${first} ${t.more} ${rest}` : title}
          {badge && (
            <span className="ml-2 inline-block rounded-lg bg-panelHi px-2 py-0.5 text-style-caption font-semibold text-text">
              {badge}
            </span>
          )}
        </>
      }
      caption={
        <>
          {joinMetaParts(meta)}
          {workout.note && (
            <span className="mt-0.5 block line-clamp-2 italic">
              {workout.note}
            </span>
          )}
        </>
      }
      value={lines.primary[0]}
    />
  );
}
