/**
 * Status: Active
 *
 * Свіжіший шаблон замість того, чиї мʼязи ще відновлюються.
 * Спека: `docs/work/specs/fizruk-fresher-template-hint.md`.
 */
import { MOBILITY_GROUP } from "../constants.js";
import { recoveryConflictsForExercise } from "./recoveryConflict.js";

type ConflictArgs = Parameters<typeof recoveryConflictsForExercise>;
type TemplateExercise = NonNullable<ConflictArgs[0]>;

export interface FresherTemplateCandidate {
  readonly lastUsedAt?: string | null | undefined;
  readonly picks: readonly TemplateExercise[];
}

/**
 * `null`, коли основні мʼязи запропонованого шаблону не «червоні» або жоден
 * кандидат не вільний від «червоних» мʼязів і позначок болю.
 */
export function pickFresherTemplate<T extends FresherTemplateCandidate>(
  proposed: readonly TemplateExercise[],
  candidates: readonly T[],
  by: ConflictArgs[1],
  injurySites: ConflictArgs[2],
): T | null {
  const conflictsOf = (ex: TemplateExercise) =>
    recoveryConflictsForExercise(ex, by, injurySites);

  const tired = proposed.some((ex) =>
    conflictsOf(ex).red.some((m) => m.role === "primary"),
  );
  if (!tired) return null;

  let best: { candidate: T; yellow: number } | null = null;
  for (const candidate of candidates) {
    // Розтяжка не дає втоми, тож без цієї умови вона вигравала б завжди.
    if (candidate.picks.every((ex) => ex.primaryGroup === MOBILITY_GROUP))
      continue;
    const conflicts = candidate.picks.map(conflictsOf);
    if (conflicts.some((c) => c.hasHardBlock)) continue;
    const yellow = conflicts.filter((c) => c.yellow.length > 0).length;
    if (
      !best ||
      yellow < best.yellow ||
      (yellow === best.yellow &&
        (candidate.lastUsedAt ?? "") < (best.candidate.lastUsedAt ?? ""))
    ) {
      best = { candidate, yellow };
    }
  }
  return best?.candidate ?? null;
}
