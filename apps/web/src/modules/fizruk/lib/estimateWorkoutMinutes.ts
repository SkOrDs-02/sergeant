/** Status: Active */
import { type Workout, workoutDurationSec } from "@sergeant/fizruk-domain";

/**
 * Скільки приблизно триватиме тренування: середня тривалість завершених,
 * округлена до 5 хв, а без власної історії 8 хв на вправу.
 */
export function estimateWorkoutMinutes(
  workouts: readonly Workout[],
  exerciseCount: number,
): number | null {
  if (!exerciseCount) return null;
  const done = workouts.filter((w) => w.endedAt);
  const avgSec = done.length
    ? done.reduce((sum, w) => sum + workoutDurationSec(w), 0) / done.length
    : 0;
  return avgSec > 300
    ? Math.max(10, Math.round(avgSec / 60 / 5) * 5)
    : Math.max(10, exerciseCount * 8);
}
