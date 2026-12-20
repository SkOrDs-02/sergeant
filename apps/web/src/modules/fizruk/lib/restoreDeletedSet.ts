/** Status: Active */
import type { WorkoutItem, WorkoutSet } from "@sergeant/fizruk-domain";

type ItemEdit = (current: WorkoutItem) => Partial<WorkoutItem> | null;
export type ItemPatch = Partial<WorkoutItem> | ItemEdit;

/** Обидва редактори видаляють останній підхід. Поки видно тост, інші
 * підходи могли змінитися, а новий рядок міг зайняти звільнене місце. */
export function restoreDeletedSet(
  original: WorkoutItem | undefined,
  snapshot: readonly WorkoutSet[],
): ItemEdit {
  const index = snapshot.length - 1;
  const removed = snapshot[index];
  return (current) => {
    // Заміна вправи зберігає id рядка у тренуванні.
    if (!removed || !original || current.exerciseId !== original.exerciseId)
      return null;
    const sets = [...(current.sets ?? [])];
    sets.splice(index, 0, removed);
    return { sets };
  };
}
