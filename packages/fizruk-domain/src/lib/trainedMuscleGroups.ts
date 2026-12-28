/**
 * Status: Active
 *
 * Треновані мʼязові групи за відновленням, для порад «що тренувати».
 */
import {
  BODY_ATLAS_MUSCLE_LABELS_UK,
  aggregateRecoveryToAtlas,
  mapDomainMuscleToAtlas,
  type BodyAtlasMuscleId,
} from "../data/bodyAtlas.js";
import type { MuscleState, RecoveryStatus } from "../domain/types.js";

/**
 * Чи накриває позначка болю цей мʼяз.
 *
 * AI-DANGER: `MuscleState.id` доменний (`pectoralis_major`), а позначка несе
 * атласний id (`chest`). Пряме порівняння пропускає травмовану групу в поради.
 */
export function isMuscleInjured(
  muscleId: string,
  injurySites: ReadonlySet<string>,
): boolean {
  const atlasId = mapDomainMuscleToAtlas(muscleId);
  return (
    injurySites.has(muscleId) || (atlasId != null && injurySites.has(atlasId))
  );
}

export interface TrainedMuscleGroup {
  readonly id: BodyAtlasMuscleId;
  readonly label: string;
  readonly status: RecoveryStatus;
  readonly daysSince: number;
}

/**
 * Групи з бодай одним навантаженням і без позначки болю, найдавніші першими.
 * Мʼяз без історії модель теж фарбує зеленим, але «відновився» про нього
 * сказати не можна, тож сюди він не потрапляє.
 */
export function selectTrainedMuscleGroups(
  by: Readonly<Record<string, MuscleState>>,
  injurySites: ReadonlySet<string>,
): TrainedMuscleGroup[] {
  const trained = Object.values(by).filter(
    (m) => m.lastAt != null && !isMuscleInjured(m.id, injurySites),
  );
  return Object.entries(aggregateRecoveryToAtlas(trained))
    .map(([id, group]) => ({
      id: id as BodyAtlasMuscleId,
      label: BODY_ATLAS_MUSCLE_LABELS_UK[id as BodyAtlasMuscleId],
      status: group.status,
      daysSince: group.daysSince ?? 0,
    }))
    .sort((a, b) => b.daysSince - a.daysSince);
}
