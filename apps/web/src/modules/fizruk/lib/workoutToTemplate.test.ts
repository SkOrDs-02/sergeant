import { describe, expect, it } from "vitest";
import type { Workout } from "@sergeant/fizruk-domain";
import { repeatableWorkouts } from "./repeatableWorkouts";
import { workoutToTemplate } from "./workoutToTemplate";

const w = (over: object) =>
  ({
    id: "w",
    startedAt: "2026-12-20T10:00:00Z",
    endedAt: "2026-12-20T11:00:00Z",
    items: [],
    groups: [],
    ...over,
  }) as unknown as Workout;
const it_ = (id: string, exerciseId: string) => ({
  id,
  exerciseId,
  nameUk: `Назва ${exerciseId}`,
});

describe("workoutToTemplate", () => {
  it("тримає порядок і суперсет, прибирає дублі й вправи поза каталогом", () => {
    const draft = workoutToTemplate(
      w({
        items: [it_("1", "b"), it_("2", "a"), it_("3", "gone"), it_("4", "b")],
        groups: [
          { id: "g", type: "circuit", itemIds: ["1", "2", "3"], restSec: 30 },
          { id: "h", itemIds: ["3", "4"] },
        ],
      }),
      (id) => id !== "gone",
    );
    expect(draft.exerciseIds).toEqual(["b", "a"]);
    expect(draft.skipped).toEqual(["Назва gone"]);
    expect(draft.groups).toEqual([
      {
        id: expect.any(String),
        type: "circuit",
        exerciseIds: ["b", "a"],
        restSec: 30,
      },
    ]);
  });
});

describe("repeatableWorkouts", () => {
  it("новіші першими; без активних, занять і швидких записів", () => {
    const list = repeatableWorkouts([
      w({ id: "old", items: [it_("1", "a")] }),
      w({
        id: "new",
        startedAt: "2026-12-25T10:00:00Z",
        items: [it_("1", "a")],
      }),
      w({ id: "active", endedAt: null, items: [it_("1", "a")] }),
      w({ id: "activity", items: [it_("1", "activity:run")] }),
      w({ id: "pushups:1", items: [it_("1", "a")] }),
      w({ id: "empty" }),
    ]);
    expect(list.map((x) => x.id)).toEqual(["new", "old"]);
  });
});
