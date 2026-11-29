/**
 * Last validated: 2026-11-18
 * Status: Active
 *
 * Фз-2 (OD-28): підсумок у підтвердженні «Завершити зараз?» і вікно на
 * «Повернутись у сесію». Число 10 с задане рішенням власника.
 */
import { pluralUa } from "@sergeant/shared";
import type { Workout, WorkoutItem, WorkoutSet } from "@sergeant/fizruk-domain";
import { isSetCompleted } from "@sergeant/fizruk-domain/domain";
import { messages } from "@shared/i18n/uk";
import { fmtVolume } from "../../lib/numberFmt";
import { formatWorkoutItemsCount } from "../../lib/workoutItemsLabel";

/** Скільки після завершення можна повернутись у сесію (рішення OD-28). */
export const FINISH_UNDO_WINDOW_MS = 10_000;

export interface FinishConfirmFacts {
  durationSec: number;
  items: number;
  /**
   * Вправи з хоча б одним зарахованим підходом (`computeWorkoutDoneItemCount`):
   * «1 з 2 вправ», як плитка «Вправ 1 з 2» підсумку (2026-11-19).
   */
  doneItems: number;
  /** Зараховані підходи (`computeWorkoutSetCount`), не рядки. */
  sets: number;
  tonnageKg: number;
}

/** «30 хв · 1 вправа · 2 підходи · 870 кг×повт» */
export function buildFinishConfirmSummary(f: FinishConfirmFacts): string {
  const c = messages.fizruk.finishConfirm;
  const minutes = Math.floor(Math.max(0, f.durationSec) / 60);
  const parts = [
    minutes > 0
      ? c.minutes.replace("{n}", String(minutes))
      : c.seconds.replace("{n}", String(Math.max(0, f.durationSec))),
    formatWorkoutItemsCount(f.doneItems, f.items),
    `${f.sets} ${pluralUa(f.sets, { one: c.setOne, few: c.setFew, many: c.setMany })}`,
  ];
  if (f.tonnageKg > 0) {
    parts.push(
      `${fmtVolume(f.tonnageKg)} ${messages.fizruk.workoutSummary.kgUnit}`,
    );
  }
  return parts.join(" · ");
}

/** Друге речення підтвердження: скільки секунд буде на повернення. */
export function finishUndoHint(): string {
  return messages.fizruk.finishConfirm.undoHint.replace(
    "{sec}",
    String(FINISH_UNDO_WINDOW_MS / 1000),
  );
}

/**
 * Рядок зі значеннями, але явно «не зроблений» (`done: false`): план
 * програми чи «+ Підхід», на якому не поставили ✓. Підсумок, обʼєм і рекорди
 * його не бачать, тож діалог завершення мусить про це сказати (аудит 2026-11-29).
 */
function isFilledButUnmarked(set: WorkoutSet, item: WorkoutItem): boolean {
  return set.done === false && isSetCompleted({ ...set, done: null }, item);
}

/** Скільки рядків зі значеннями лишилось без ✓. Порожні планові не рахуються. */
export function countUnmarkedFilledSets(
  workout: Pick<Workout, "items"> | null | undefined,
): number {
  let n = 0;
  for (const it of workout?.items || []) {
    for (const s of it.sets || []) if (isFilledButUnmarked(s, it)) n += 1;
  }
  return n;
}

/** Вправи, де є такі рядки, з уже позначеними `done: true` підходами. */
export function markFilledSetsDone(
  workout: Pick<Workout, "items"> | null | undefined,
): Array<{ itemId: string; sets: WorkoutSet[] }> {
  const patches: Array<{ itemId: string; sets: WorkoutSet[] }> = [];
  for (const it of workout?.items || []) {
    const sets = it.sets || [];
    if (!sets.some((s) => isFilledButUnmarked(s, it))) continue;
    patches.push({
      itemId: it.id,
      sets: sets.map((s) =>
        isFilledButUnmarked(s, it) ? { ...s, done: true } : s,
      ),
    });
  }
  return patches;
}

/** Порожнє тренування: жодної зробленої вправи й жодного рядка «без ✓». */
export function isEmptyWorkoutForFinish(
  workout: Workout,
  doneItems: number,
): boolean {
  return doneItems === 0 && countUnmarkedFilledSets(workout) === 0;
}
