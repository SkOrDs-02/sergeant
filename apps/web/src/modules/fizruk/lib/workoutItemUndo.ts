/** Status: Active. Тост може пережити вихід із Фізрука на хаб. */
import type { Workout } from "@sergeant/fizruk-domain";
import { getFizrukWriteOwner } from "./sqliteWriter/index";

export function workoutItemUndo(
  restore: (current: Workout) => Partial<Workout> | null,
) {
  const owner = getFizrukWriteOwner();
  return Object.assign(
    (current: Workout) =>
      owner === getFizrukWriteOwner() ? restore(current) : null,
    { restoreItemOwner: owner },
  );
}
