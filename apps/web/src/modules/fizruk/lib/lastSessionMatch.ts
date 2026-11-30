/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import type { WorkoutSet } from "@sergeant/fizruk-domain";
import { isWarmupSet } from "@sergeant/fizruk-domain/domain";

/**
 * «Було» для рядка `idx` із підходів минулої сесії. Зіставлення йде за
 * порядком серед підходів ТОГО Ж роду: робочий рядок бере n-й робочий підхід
 * минулого разу, розминковий n-й розминковий. Позиційне `last[idx]` брало
 * повтори з розминки (40×10, потім 60×8…), бо список «було» містить і
 * розминку, а план програми сіється лише з робочих підходів.
 */
export function matchLastSessionSet(
  sets: readonly WorkoutSet[],
  idx: number,
  lastSessionSets: readonly WorkoutSet[],
): WorkoutSet | null {
  const warm = isWarmupSet(sets[idx]);
  let rank = 0;
  for (let i = 0; i < idx; i += 1) {
    if (isWarmupSet(sets[i]) === warm) rank += 1;
  }
  return lastSessionSets.filter((s) => isWarmupSet(s) === warm)[rank] ?? null;
}
