/**
 * План вправи шаблону, виведений з історії (F5 аудиту Фізрука, 2026-11-29).
 *
 * AI-CONTEXT: шаблон не несе плану (схема й синк не змінюються): це назва й
 * послідовність вправ. План береться з ОСТАННЬОГО ЗАВЕРШЕНОГО тренування, де
 * вправа мала хоча б один робочий підхід (`isWorkingSet`: зарахований і не
 * розминка), тож розминка й незроблені рядки плану в нього не потрапляють.
 * Це підказка, а не вимога: канон §2 («хвалити відновлення, а не обʼєм») тут
 * не порушується, бо жодного числа-досягнення не виводиться, лише «що було
 * минулого разу».
 *
 * Тип виміру (`itemMeasure`): повтори → `reps`, час → `time`; дистанція
 * (кардіо) плану «підходи × повтори» не має, тож `null`.
 */

import { isWorkingSet } from "../workouts/setCompletion.js";
import { itemMeasure, measureCountsBy } from "../workouts/measure.js";

export interface TemplatePlanSetLike {
  readonly weightKg?: unknown;
  readonly reps?: unknown;
  readonly durationSec?: unknown;
  readonly distanceM?: unknown;
  readonly done?: unknown;
  readonly setType?: unknown;
}

export interface TemplatePlanItemLike {
  readonly exerciseId?: string | null | undefined;
  readonly type?: string | null | undefined;
  readonly measure?: unknown;
  readonly durationSec?: unknown;
  readonly sets?:
    ReadonlyArray<TemplatePlanSetLike | null | undefined> | null | undefined;
}

export interface TemplatePlanWorkoutLike {
  readonly id?: string | undefined;
  readonly startedAt?: string | undefined;
  readonly endedAt?: string | null | undefined;
  readonly items?:
    ReadonlyArray<TemplatePlanItemLike | null | undefined> | undefined;
}

/** Робочі підходи останнього виконання: «3 × 8 · 80 кг» чи «3 × 45 с». */
export type TemplateExercisePlan =
  | {
      readonly kind: "reps";
      readonly sets: number;
      readonly repsMin: number;
      readonly repsMax: number;
      /** Найбільша вага робочих підходів; 0 для вправ із власною вагою. */
      readonly weightKg: number;
      /** Найменша вага робочих підходів (піраміда: 60 → 80). */
      readonly weightMinKg: number;
      /** Вага кожного робочого підходу по порядку (довжина = `sets`). */
      readonly weightsKg: readonly number[];
      readonly sourceWorkoutId: string | null;
    }
  | {
      readonly kind: "time";
      readonly sets: number;
      readonly secMin: number;
      readonly secMax: number;
      readonly weightKg: number;
      readonly weightMinKg: number;
      readonly weightsKg: readonly number[];
      readonly sourceWorkoutId: string | null;
    };

function positive(n: unknown): number {
  const x = Number(n);
  return Number.isFinite(x) && x > 0 ? x : 0;
}

function startMs(w: TemplatePlanWorkoutLike): number {
  const t = Date.parse(w.startedAt ?? "");
  return Number.isFinite(t) ? t : 0;
}

function planFromItem(
  item: TemplatePlanItemLike,
  sourceWorkoutId: string | null,
): TemplateExercisePlan | null {
  const dim = measureCountsBy(itemMeasure(item));
  if (dim === "distance") return null;
  const working = (item.sets ?? []).filter((s): s is TemplatePlanSetLike =>
    isWorkingSet(s, item),
  );
  if (working.length === 0) return null;
  const weightsKg = working.map((s) => positive(s.weightKg));
  const weightKg = Math.max(0, ...weightsKg);
  const weightMinKg = Math.min(...weightsKg);
  if (dim === "time") {
    const secs = working.map((s) => Math.round(positive(s.durationSec)));
    return {
      kind: "time",
      sets: working.length,
      secMin: Math.min(...secs),
      secMax: Math.max(...secs),
      weightKg,
      weightMinKg,
      weightsKg,
      sourceWorkoutId,
    };
  }
  const reps = working.map((s) => Math.round(positive(s.reps)));
  return {
    kind: "reps",
    sets: working.length,
    repsMin: Math.min(...reps),
    repsMax: Math.max(...reps),
    weightKg,
    weightMinKg,
    weightsKg,
    sourceWorkoutId,
  };
}

/**
 * План вправи з історії або `null`, коли завершеного тренування з робочими
 * підходами цієї вправи немає. Порядок масиву `workouts` не важливий: бере
 * найпізніший `startedAt`.
 */
export function lastExercisePlan(
  workouts: readonly TemplatePlanWorkoutLike[] | null | undefined,
  exerciseId: string,
): TemplateExercisePlan | null {
  let best: { plan: TemplateExercisePlan; at: number } | null = null;
  for (const w of workouts ?? []) {
    if (!w?.endedAt) continue;
    const at = startMs(w);
    if (best && at <= best.at) continue;
    for (const item of w.items ?? []) {
      if (!item || item.exerciseId !== exerciseId) continue;
      const plan = planFromItem(item, w.id ?? null);
      if (plan) {
        best = { plan, at };
        break;
      }
    }
  }
  return best?.plan ?? null;
}

/** Плани для списку вправ шаблону: `exerciseId → план | null`. */
export function templateExercisePlans(
  workouts: readonly TemplatePlanWorkoutLike[] | null | undefined,
  exerciseIds: readonly string[] | null | undefined,
): Map<string, TemplateExercisePlan | null> {
  const out = new Map<string, TemplateExercisePlan | null>();
  for (const id of exerciseIds ?? []) {
    if (!out.has(id)) out.set(id, lastExercisePlan(workouts, id));
  }
  return out;
}
