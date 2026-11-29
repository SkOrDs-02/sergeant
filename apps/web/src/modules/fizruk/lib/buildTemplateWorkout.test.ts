import { describe, expect, it } from "vitest";
import { buildTemplateWorkout } from "./buildTemplateWorkout";

const ex = (id: string) =>
  ({
    id,
    name: { uk: id },
    primaryGroup: "chest",
    muscles: { primary: ["pec"], secondary: [] },
  }) as never;

describe("buildTemplateWorkout", () => {
  it("кладе вправи й групи в один обʼєкт; itemIds вказують на id вправ", () => {
    const w = buildTemplateWorkout(
      {
        groups: [
          { id: "g1", type: "superset", exerciseIds: ["a", "b"], restSec: 45 },
        ],
      },
      [ex("a"), ex("b"), ex("c")],
    );
    expect(w.endedAt).toBeNull();
    expect(w.items.map((i) => i.exerciseId)).toEqual(["a", "b", "c"]);
    expect(w.groups).toHaveLength(1);
    expect(w.groups![0]).toMatchObject({ type: "superset", restSec: 45 });
    expect(w.groups![0]!.itemIds).toEqual([w.items[0]!.id, w.items[1]!.id]);
  });

  it("відкидає групу, де лишилось менше двох вправ каталогу", () => {
    const w = buildTemplateWorkout(
      { groups: [{ id: "g1", exerciseIds: ["a", "gone"] }] },
      [ex("a")],
    );
    expect(w.groups).toEqual([]);
  });
});
