import { describe, expect, it } from "vitest";
import { EXERCISES, similarExercises } from "./index";

const top = (name: string, limit = 5) =>
  similarExercises(name, EXERCISES, limit).map((e) => e.id);

describe("similarExercises", () => {
  it.each([
    ["Шраги в машине Смита", "smith_shrug"],
    ["Shrug (Smith Machine)", "smith_shrug"],
    ["Жим штанги лежа средним хватом", "bench_press_barbell"],
    ["Bench Press (Barbell)", "bench_press_barbell"],
    ["Тяга верхнего блока к груди", "cable_lat_pulldown"],
    ["Lateral Raise (Machine)", "machine_lateral_raise"],
    ["Сгибание ног лежа", "leg_curl"],
    ["Разгибание ног в тренажере", "leg_extension"],
    ["Hanging Knee Raise", "hanging_knee_raise"],
  ])("%s: потрібна вправа серед перших пʼяти", (name, id) => {
    expect(top(name)).toContain(id);
  });

  it("тримає ліміт", () => {
    expect(top("Bench Press (Barbell)", 3)).toHaveLength(3);
  });

  it("без спільних слів чи з порожньою назвою не пропонує нічого", () => {
    expect(top("xyzzy")).toEqual([]);
    expect(top("")).toEqual([]);
  });
});
