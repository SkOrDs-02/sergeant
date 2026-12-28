/**
 * Last validated: 2026-10-09
 * Status: Active
 *
 * Повернення видаленого тренування БЕЗ екземпляра `useWorkouts`.
 *
 * AI-CONTEXT: глобальне сповіщення переживає екран підсумку та історії.
 * Після виходу React вже не викличе оновлювач стану, тому обидва шляхи
 * відновлюють тренування напряму через чергу записів.
 *
 * Чекаємо на завершення видалення, щоб відрізнити старий кеш від нової
 * редакції з тим самим id. Пізніші зміни залишаються в журналі.
 */
import { MAX_PLAUSIBLE_SESSION_MS } from "./sessionDuration";
import type { Workout } from "@sergeant/fizruk-domain";
import {
  extractWorkoutSnapshots,
  peekFizrukDualWriteState,
} from "./fizrukDualWriteState";
import {
  afterFizrukWrites,
  getFizrukWriteOwner,
  triggerFizrukDualWrite,
} from "./sqliteWriter/index";

export function restoreWorkoutDetached(
  workout: Workout,
  conflict?: { discardedAt: number; onFinished: () => void },
): void {
  const owner = getFizrukWriteOwner();
  if (!owner || !workout?.id) return;
  void afterFizrukWrites(() => {
    if (owner !== getFizrukWriteOwner()) return;
    const cached = peekFizrukDualWriteState();
    if (!cached || cached.workouts.some((w) => w.id === workout.id)) return;
    // Поки сповіщення відкрите, інший екран може розпочати нову сесію.
    const finish = !workout.endedAt && cached.workouts.some((w) => !w.endedAt);
    let restored = workout;
    if (finish) {
      const start = Date.parse(workout.startedAt);
      const discardedAt = conflict?.discardedAt ?? Date.now();
      const end = Number.isFinite(start)
        ? Math.max(
            start,
            Math.min(discardedAt, start + MAX_PLAUSIBLE_SESSION_MS),
          )
        : discardedAt;
      restored = { ...workout, endedAt: new Date(end).toISOString() };
    }
    triggerFizrukDualWrite(cached, {
      ...cached,
      workouts: [...cached.workouts, ...extractWorkoutSnapshots([restored])],
    });
    if (finish) conflict?.onFinished();
  });
}
