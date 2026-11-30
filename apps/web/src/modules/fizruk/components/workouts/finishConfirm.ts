/**
 * Last validated: 2026-11-18
 * Status: Active
 *
 * Фз-2 (OD-28): підсумок у підтвердженні «Завершити зараз?» і вікно на
 * «Повернутись у сесію». Число 10 с задане рішенням власника.
 */
import { pluralUa } from "@sergeant/shared";
import type { Workout, WorkoutItem, WorkoutSet } from "@sergeant/fizruk-domain";
import { isSetCompleted, isWarmupSet } from "@sergeant/fizruk-domain/domain";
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

/**
 * Скільки РОБОЧИХ підходів лишилось без ✓ (`isWorkingSet`, як лічильник
 * «Підходів» підсумку). Розминка тут не рахується: після позначки вона не
 * збільшить «Підходів», тож обіцяти цього не можна. Порожні планові — ні.
 */
export function countUnmarkedFilledSets(
  workout: Pick<Workout, "items"> | null | undefined,
): number {
  let n = 0;
  for (const it of workout?.items || []) {
    for (const s of it.sets || []) {
      if (isFilledButUnmarked(s, it) && !isWarmupSet(s)) n += 1;
    }
  }
  return n;
}

/** Є хоч один рядок зі значеннями без ✓ (розминка теж). */
function hasAnyUnmarkedFilled(workout: Pick<Workout, "items">): boolean {
  return (workout.items || []).some((it) =>
    (it.sets || []).some((s) => isFilledButUnmarked(s, it)),
  );
}

/**
 * Нові `items` тренування з позначеними `done: true` рядками зі значеннями
 * (розминки теж: вони йдуть у відновлення). `null` — нічого позначати.
 * Один масив на все тренування, щоб запис був єдиний.
 */
export function markFilledSetsDone(
  workout: Pick<Workout, "items"> | null | undefined,
): WorkoutItem[] | null {
  if (!workout || !hasAnyUnmarkedFilled(workout)) return null;
  return (workout.items || []).map((it) =>
    (it.sets || []).some((s) => isFilledButUnmarked(s, it))
      ? {
          ...it,
          sets: (it.sets || []).map((s) =>
            isFilledButUnmarked(s, it) ? { ...s, done: true } : s,
          ),
        }
      : it,
  );
}

/**
 * Порожнє тренування: жодної зробленої вправи, жодного зарахованого підходу
 * (розминка теж: відновлення бачить її як навантаження) і жодного рядка зі
 * значеннями без ✓.
 */
export function isEmptyWorkoutForFinish(
  workout: Workout,
  doneItems: number,
): boolean {
  if (doneItems > 0 || hasAnyUnmarkedFilled(workout)) return false;
  return !(workout.items || []).some((it) =>
    (it.sets || []).some((s) => isSetCompleted(s, it)),
  );
}
