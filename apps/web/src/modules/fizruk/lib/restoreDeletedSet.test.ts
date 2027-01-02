/** Status: Active */
import { expect, it, vi } from "vitest";
import type { WorkoutItem } from "@sergeant/fizruk-domain";
import { createSetUndo } from "./restoreDeletedSet";

vi.mock("./sqliteWriter/index", () => ({ getFizrukWriteOwner: () => "qa" }));

const sets = [21.5, 42.5, 63.5, 84.5].map((weightKg, i) => ({
  weightKg,
  reps: i + 6,
  rpe: i + 4,
}));
const item: WorkoutItem = {
  id: "a",
  exerciseId: "bench",
  nameUk: "Жим",
  primaryGroup: "chest",
  musclesPrimary: ["chest"],
  musclesSecondary: [],
  type: "strength",
  sets,
};

it.each(["012", "021", "102", "120", "201", "210"])(
  "restores three deletions in order %s",
  (order) => {
    const prepare = createSetUndo();
    let current = item;
    const undo = [4, 3, 2].map((length) => {
      const restore = prepare(current, sets.slice(0, length));
      current = { ...current, sets: sets.slice(0, length - 1) };
      return restore;
    });
    for (const n of order) {
      const restore = undo[Number(n)];
      if (!restore) throw new Error("Missing undo action");
      const patch = restore();
      const edit = patch(current);
      expect(patch(current)).toEqual(edit);
      current = { ...current, ...edit };
    }
    expect(current.sets).toEqual(sets);
  },
);

it("keeps later additions and edits when restoring older deletions", () => {
  const prepare = createSetUndo();
  const undoLast = prepare(item, sets);
  const undoThird = prepare(item, sets.slice(0, 3));
  const edited = { weightKg: 25, reps: 12 };
  const added = { weightKg: 91, reps: 2 };
  const remaining = [edited, ...sets.slice(1, 2)];
  const current = { ...item, sets: [...remaining, added] };
  const first = { ...current, ...undoLast()(current) };
  expect(undoThird()(first)?.sets).toEqual([
    ...remaining,
    ...sets.slice(2),
    added,
  ]);
});

it("keeps the order across editors without mixing workouts with the same item id", () => {
  const prepare = createSetUndo();
  const fourth = prepare(item, sets, "first");
  const third = prepare(item, sets.slice(0, 3), "first");
  const other = prepare(item, sets, "second");
  const second = prepare(item, sets.slice(0, 2), "first");
  const added = { weightKg: 95.5, reps: 12 };
  let current: WorkoutItem = { ...item, sets: [...sets.slice(0, 1), added] };
  for (const undo of [fourth, third, second]) {
    current = { ...current, ...undo()(current) };
  }
  expect(current.sets).toEqual([...sets, added]);
  expect(other()({ ...item, sets: sets.slice(0, 3) })?.sets).toEqual(sets);
});
