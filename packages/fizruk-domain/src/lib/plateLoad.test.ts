import { describe, expect, it } from "vitest";
import { findExerciseById } from "../data/index.js";
import { barbellPlatesMode, plateLoad } from "./plateLoad.js";

describe("plateLoad", () => {
  it.each([
    [80, 20, [25, 5]],
    [100, 20, [25, 15]],
    [82.5, 20, [25, 5, 1.25]],
    [60, 15, [20, 2.5]],
    [180, 20, [25, 25, 25, 5]],
    [20, 20, []],
  ])("%s кг на грифі %s", (total, bar, perSide) => {
    expect(plateLoad(total, bar)).toEqual({ kind: "exact", perSide });
  });

  it("каже дві найближчі ваги, коли потрібної не зібрати", () => {
    expect(plateLoad(81)).toEqual({
      kind: "nearest",
      lowerKg: 80,
      upperKg: 82.5,
    });
  });

  it("вага, менша за гриф", () => {
    expect(plateLoad(15)).toEqual({ kind: "below_bar" });
    expect(plateLoad(Number.NaN)).toEqual({ kind: "below_bar" });
  });

  it("обходиться без вимкнених дисків", () => {
    // 20 на бік: жадібний підбір узяв би 15 і застряг.
    expect(plateLoad(60, 20, [15, 10])).toEqual({
      kind: "exact",
      perSide: [10, 10],
    });
    expect(plateLoad(82.5, 20, [25, 20, 15, 10, 5])).toEqual({
      kind: "nearest",
      lowerKg: 80,
      upperKg: 90,
    });
  });

  it("без жодного диска лишається гриф", () => {
    expect(plateLoad(60, 20, [])).toEqual({
      kind: "nearest",
      lowerKg: 20,
      upperKg: null,
    });
  });
});

describe("barbellPlatesMode", () => {
  it.each([
    ["bench_press_barbell", "auto"],
    ["romanian_deadlift", "menu"],
    ["t_bar_row", null],
    ["landmine_press", null],
    ["landmine_rotation", null],
    ["meadows_row", null],
  ])("%s → %s", (id, mode) => {
    const exercise = findExerciseById(id);
    expect(exercise).toBeTruthy();
    expect(barbellPlatesMode(exercise)).toBe(mode);
  });

  it("без штанги чи без вправи дисків немає", () => {
    expect(barbellPlatesMode({ equipment: ["dumbbell"] })).toBeNull();
    expect(barbellPlatesMode(null)).toBeNull();
  });
});
