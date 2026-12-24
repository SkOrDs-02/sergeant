/**
 * Last validated: 2026-12-24
 * Status: Active
 *
 * Мʼязи тренування, які ще відновлюються, одним рядком. Втома не зупиняє
 * старт (рішення власника 2026-12-24): перелік стоїть просто на картці, а
 * вікно з підтвердженням лишилось тільки для позначки болю (ADR-0083).
 */
import { recoveryConflictsForExercise } from "@sergeant/fizruk-domain";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";
import { messages } from "@shared/i18n/uk";

const SHOWN = 3;

type RecoveryBy = Parameters<typeof recoveryConflictsForExercise>[1];

/** Назви без повторів, найменш відновлені першими. */
export function recoveringMuscles(
  picks: readonly RawExerciseDef[],
  by: RecoveryBy,
): string[] {
  const red = new Set<string>();
  const yellow = new Set<string>();
  for (const ex of picks) {
    const conflicts = recoveryConflictsForExercise(ex, by);
    for (const m of conflicts.red) red.add(m.label.toLocaleLowerCase("uk"));
    for (const m of conflicts.yellow)
      yellow.add(m.label.toLocaleLowerCase("uk"));
  }
  return [...new Set([...red, ...yellow])];
}

export function recoveringMusclesLine(
  picks: readonly RawExerciseDef[],
  by: RecoveryBy,
): string | null {
  const labels = recoveringMuscles(picks, by);
  if (labels.length === 0) return null;
  const hero = messages.fizruk.hero;
  // «й ще 1» займає стільки ж місця, скільки сама назва, тож хвіст від двох.
  if (labels.length <= SHOWN + 1) return labels.join(", ");
  return hero.recoveringMore
    .replace("{list}", labels.slice(0, SHOWN).join(", "))
    .replace("{n}", String(labels.length - SHOWN));
}
