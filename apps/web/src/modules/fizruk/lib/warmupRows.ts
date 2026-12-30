import type { WarmupStep, WorkoutSet } from "@sergeant/fizruk-domain";
import {
  isSetCompleted,
  isWarmupSet,
  type SetCompletionItemContext,
} from "@sergeant/fizruk-domain/domain";

export interface WarmupRowsPlan {
  sets: WorkoutSet[];
  /** Звідки рядок: індекс у попередньому списку або `null` для нового. */
  origin: Array<number | null>;
}

/** Розминкові рядки, які ще не зроблено: їх аркуш може замінити. */
export function hasPendingWarmup(
  sets: readonly WorkoutSet[],
  item: SetCompletionItemContext,
): boolean {
  return sets.some((s) => isWarmupSet(s) && !isSetCompleted(s, item));
}

/** Кроки, важчі за вже зроблену розминку: легші повторювати нема сенсу. */
export function stepsAfterDoneWarmup(
  steps: readonly WarmupStep[],
  sets: readonly WorkoutSet[],
  item: SetCompletionItemContext,
): WarmupStep[] {
  const doneKg = sets
    .filter((s) => isWarmupSet(s) && isSetCompleted(s, item))
    .map((s) => Number(s.weightKg) || 0);
  const heaviest = Math.max(0, ...doneKg);
  return steps.filter((s) => s.weightKg > heaviest);
}

/**
 * Обрані кроки стають рядками `warmup` перед першим робочим підходом і
 * замінюють незроблену розминку. Зроблені й робочі рядки не чіпаються.
 */
export function planWarmupRows(
  sets: readonly WorkoutSet[],
  steps: readonly WarmupStep[],
  item: SetCompletionItemContext,
): WarmupRowsPlan {
  const kept = sets
    .map((set, index) => ({ set, index: index as number | null }))
    .filter(({ set }) => !isWarmupSet(set) || isSetCompleted(set, item));
  const firstWorking = kept.findIndex(({ set }) => !isWarmupSet(set));
  const at = firstWorking === -1 ? kept.length : firstWorking;
  const added = steps.map(({ weightKg, reps }) => ({
    set: { weightKg, reps, setType: "warmup", done: false } as WorkoutSet,
    index: null,
  }));
  const rows = [...kept.slice(0, at), ...added, ...kept.slice(at)];
  return { sets: rows.map((r) => r.set), origin: rows.map((r) => r.index) };
}
