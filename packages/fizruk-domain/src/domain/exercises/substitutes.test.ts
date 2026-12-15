import { describe, expect, it } from "vitest";
import { findSubstituteExercises } from "./substitutes.js";

const ex = (
  id: string,
  primary: string[],
  secondary: string[] = [],
  primaryGroup = "chest",
) => ({
  id,
  name: { uk: id },
  primaryGroup,
  muscles: { primary, secondary },
});

const target = {
  exerciseId: "bench",
  primaryGroup: "chest",
  musclesPrimary: ["pec"],
  musclesSecondary: ["tri"],
};

describe("findSubstituteExercises", () => {
  it("повертає лише вправи зі спільним primary-мʼязом, без самої вправи", () => {
    const res = findSubstituteExercises(target, [
      ex("bench", ["pec"]),
      ex("fly", ["pec"]),
      ex("squat", ["quad"], [], "legs"),
    ]);
    expect(res.map((r) => r.exercise.id)).toEqual(["fly"]);
  });

  it("вужчий збіг мʼязів вище; спільні secondary розвʼязують нічию", () => {
    const res = findSubstituteExercises(target, [
      ex("wide", ["pec", "delt"]),
      ex("fly", ["pec"]),
      ex("press", ["pec"], ["tri"]),
    ]);
    expect(res.map((r) => r.exercise.id)).toEqual(["press", "fly", "wide"]);
  });

  it("при рівному збігу вправи з історії йдуть першими", () => {
    const res = findSubstituteExercises(
      target,
      [ex("a-fly", ["pec"]), ex("b-dip", ["pec"])],
      { doneExerciseIds: ["b-dip"] },
    );
    expect(res.map((r) => [r.exercise.id, r.doneBefore])).toEqual([
      ["b-dip", true],
      ["a-fly", false],
    ]);
  });

  it("небажані (біль, червоне відновлення) опускаються в кінець, але лишаються", () => {
    const res = findSubstituteExercises(
      target,
      [ex("press", ["pec"], ["tri"]), ex("fly", ["pec"])],
      { deprioritizeIds: ["press"] },
    );
    expect(res.map((r) => r.exercise.id)).toEqual(["fly", "press"]);
  });

  it("не пропонує вправи, що вже є в сесії, і поважає limit", () => {
    const catalog = [ex("a", ["pec"]), ex("b", ["pec"]), ex("c", ["pec"])];
    const res = findSubstituteExercises(target, catalog, {
      excludeIds: ["a"],
      limit: 1,
    });
    expect(res.map((r) => r.exercise.id)).toEqual(["b"]);
  });

  it("без мʼязів у цілі шукає за primaryGroup", () => {
    const res = findSubstituteExercises(
      { exerciseId: "x", primaryGroup: "back" },
      [ex("row", ["lat"], [], "back"), ex("fly", ["pec"])],
    );
    expect(res.map((r) => r.exercise.id)).toEqual(["row"]);
  });

  it("порожній результат, коли схожих немає", () => {
    expect(findSubstituteExercises(target, [ex("squat", ["quad"])])).toEqual(
      [],
    );
  });

  it("не міняє силову вправу на розтяжку і розтяжку на силову", () => {
    const catalog = [
      ex("fly", ["pec"]),
      ex("doorway_stretch", ["pec"], [], "mobility"),
      ex("wall_stretch", ["pec"], [], "mobility"),
    ];
    expect(
      findSubstituteExercises(target, catalog).map((r) => r.exercise.id),
    ).toEqual(["fly"]);
    expect(
      findSubstituteExercises(
        {
          exerciseId: "doorway_stretch",
          primaryGroup: "mobility",
          musclesPrimary: ["pec"],
        },
        catalog,
      ).map((r) => r.exercise.id),
    ).toEqual(["wall_stretch"]);
  });
});
