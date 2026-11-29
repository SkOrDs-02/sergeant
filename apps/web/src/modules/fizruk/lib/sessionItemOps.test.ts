import { describe, expect, it } from "vitest";
import type { WorkoutItem } from "@sergeant/fizruk-domain";
import {
  hasCountedProgress,
  moveSessionItem,
  replaceSessionItem,
} from "./sessionItemOps";

const mk = (id: string): WorkoutItem =>
  ({
    id,
    exerciseId: `ex-${id}`,
    nameUk: id,
    type: "strength",
    primaryGroup: "chest",
    musclesPrimary: ["pec"],
    musclesSecondary: [],
    sets: [{ weightKg: 50, reps: 5 }],
  }) as WorkoutItem;

describe("moveSessionItem", () => {
  const items = [mk("a"), mk("b"), mk("c")];
  it("рухає вгору й вниз, не мутує вхід", () => {
    expect(moveSessionItem(items, "b", -1).map((x) => x.id)).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(moveSessionItem(items, "b", 1).map((x) => x.id)).toEqual([
      "a",
      "c",
      "b",
    ]);
    expect(items.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
  it("на краю нічого не міняє", () => {
    expect(moveSessionItem(items, "a", -1).map((x) => x.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(moveSessionItem(items, "c", 1).map((x) => x.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});

describe("replaceSessionItem", () => {
  it("зберігає id і позицію, засіває рядки як нове додавання", () => {
    const next = replaceSessionItem(
      [mk("a"), mk("b"), mk("c")],
      "b",
      {
        id: "fly",
        name: { uk: "Розведення" },
        primaryGroup: "chest",
        muscles: { primary: ["pec"], secondary: ["delt"] },
      },
      null,
    );
    expect(next.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(next[1]).toMatchObject({
      id: "b",
      exerciseId: "fly",
      nameUk: "Розведення",
      musclesSecondary: ["delt"],
      type: "strength",
      sets: [{ weightKg: 0, reps: 0 }],
    });
    expect(next[0]?.exerciseId).toBe("ex-a");
  });

  it("вправа на час отримує тип виміру з каталогу", () => {
    const next = replaceSessionItem([mk("a")], "a", {
      id: "plank",
      name: { uk: "Планка" },
      primaryGroup: "core",
      measure: "time",
    });
    expect(next[0]).toMatchObject({ measure: "time", type: "time" });
  });
});

describe("hasCountedProgress", () => {
  it("рахує лише зараховані підходи", () => {
    const x = mk("a");
    expect(hasCountedProgress(x, () => false, true)).toBe(false);
    expect(hasCountedProgress(x, () => true, true)).toBe(true);
    const cardio = { ...x, type: "time", durationSec: 600 } as WorkoutItem;
    expect(hasCountedProgress(cardio, () => false, false)).toBe(true);
    expect(hasCountedProgress(x, () => true, false)).toBe(false);
  });
});
