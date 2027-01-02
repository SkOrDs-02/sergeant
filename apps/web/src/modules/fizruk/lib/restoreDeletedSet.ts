/** Status: Active */
import type { WorkoutItem, WorkoutSet } from "@sergeant/fizruk-domain";

import { getFizrukWriteOwner } from "./sqliteWriter/index";
type ItemEdit = ((current: WorkoutItem) => Partial<WorkoutItem> | null) & {
  readonly owner?: string | null;
};
export type ItemPatch = Partial<WorkoutItem> | ItemEdit;

/** Редактори видаляють лише останній рядок. У кожного відкритого
 * редактора своя послідовність номерів. Вона зберігає порядок навіть
 * для однакових підходів і не потрапляє в дані тренування. */
export function createSetUndo() {
  const orders = new Map<string, number[]>();
  let next = 0;
  return (
    original: WorkoutItem | undefined,
    snapshot: readonly WorkoutSet[],
  ) => {
    const owner = getFizrukWriteOwner();
    const key = JSON.stringify([owner, original?.id, original?.exerciseId]);
    const order = orders.get(key) ?? [];
    orders.set(key, order);
    // Між видаленнями могли додати нові підходи.
    order.length = Math.min(order.length, snapshot.length);
    while (order.length < snapshot.length) order.push(next++);
    const rank = order.pop();
    const removed = snapshot.at(-1);

    // Позицію визначаємо під час натискання, поза функцією зміни стану.
    return (): ItemEdit => {
      if (rank === undefined || !removed || !original || order.includes(rank))
        return () => null;
      const index = order.filter((value) => value < rank).length;
      order.splice(index, 0, rank);
      const restore = (current: WorkoutItem) => {
        if (
          owner !== getFizrukWriteOwner() ||
          current.exerciseId !== original.exerciseId
        )
          return null;
        const sets = [...(current.sets ?? [])];
        sets.splice(index, 0, removed);
        return { sets };
      };
      return Object.assign(restore, { owner });
    };
  };
}
