/**
 * Числа рядка історії тренувань (F3 аудиту Фізрука, 2026-11-29).
 *
 * AI-CONTEXT: усе рахується наявними предикатами (`isWorkingSet` через
 * `computeWorkoutSetCount` / `computeWorkoutDoneItemCount` /
 * `computeWorkoutTonnageKg`), нового визначення «зарахованого» тут немає.
 * Для тренувань без повторень (кардіо, «Заняття й час») рядок показує час,
 * дистанцію й темп замість підходів (`timedOnly`). Обʼєм «кг×повт» лишається
 * контекстом, а не досягненням: канон §2.
 */

import {
  computeWorkoutDoneItemCount,
  computeWorkoutDurationSec,
  computeWorkoutSetCount,
  computeWorkoutTonnageKg,
} from "../workouts/journal.js";
import { isWorkingSet } from "../workouts/setCompletion.js";
import { itemMeasure, measureCountsBy } from "../workouts/measure.js";
import type { WorkoutSummaryInput } from "../workouts/types.js";

export interface HistoryItemLike {
  readonly type?: string | undefined;
  readonly measure?: unknown;
  readonly sets?:
    | ReadonlyArray<
        | {
            readonly weightKg?: unknown;
            readonly reps?: unknown;
            readonly durationSec?: unknown;
            readonly distanceM?: unknown;
            readonly done?: unknown;
            readonly setType?: unknown;
          }
        | null
        | undefined
      >
    | undefined;
  readonly durationSec?: unknown;
  readonly distanceM?: unknown;
}

export interface WorkoutHistoryStats {
  /** Тривалість від початку до завершення; `null` для незавершеного. */
  readonly durationSec: number | null;
  readonly itemCount: number;
  readonly doneItemCount: number;
  readonly setCount: number;
  readonly tonnageKg: number;
  /** Жодна вправа не міряється повтореннями: кардіо чи заняття за часом. */
  readonly timedOnly: boolean;
  readonly distanceM: number;
  /** Час на вправах-дистанціях (для темпу), не час усього тренування. */
  readonly cardioDurationSec: number;
  /** Хвилин на кілометр, коли відомі і час, і дистанція. */
  readonly paceMinKm: number | null;
}

function positive(n: unknown): number {
  const x = Number(n);
  return Number.isFinite(x) && x > 0 ? x : 0;
}

export function computeWorkoutHistoryStats(
  w: WorkoutSummaryInput | null | undefined,
): WorkoutHistoryStats {
  const items = (w?.items ?? []).filter((it): it is HistoryItemLike =>
    Boolean(it),
  );
  let distanceM = 0;
  let cardioDurationSec = 0;
  for (const it of items) {
    if (measureCountsBy(itemMeasure(it)) !== "distance") continue;
    const working = (it.sets ?? []).filter((s) => isWorkingSet(s, it));
    if (working.length > 0) {
      for (const s of working) {
        distanceM += positive(s?.distanceM);
        cardioDurationSec += positive(s?.durationSec);
      }
    } else if (positive(it.distanceM) > 0) {
      // Старий запис без підходів: сума лежить на вправі.
      distanceM += positive(it.distanceM);
      cardioDurationSec += positive(it.durationSec);
    }
  }
  const timedOnly =
    items.length > 0 &&
    items.every((it) => measureCountsBy(itemMeasure(it)) !== "reps");
  return {
    durationSec: computeWorkoutDurationSec(w),
    itemCount: items.length,
    doneItemCount: computeWorkoutDoneItemCount(w),
    setCount: computeWorkoutSetCount(w),
    tonnageKg: computeWorkoutTonnageKg(w),
    timedOnly,
    distanceM,
    cardioDurationSec,
    paceMinKm:
      distanceM > 0 && cardioDurationSec > 0
        ? cardioDurationSec / 60 / (distanceM / 1000)
        : null,
  };
}
