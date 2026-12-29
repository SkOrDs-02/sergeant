// Status: Active
import { describe, expect, it } from "vitest";
import { isExerciseMeasure, isWorkoutSetType } from "./exerciseMeasure";

describe("isExerciseMeasure", () => {
  it.each([
    "weight_reps",
    "reps",
    "weight_time",
    "time",
    "weight_distance",
    "distance_time",
  ])("accepts the persisted measure %s", (value) => {
    expect(isExerciseMeasure(value)).toBe(true);
  });

  it("rejects absent data and exercise categories in place of a measure", () => {
    expect(isExerciseMeasure(undefined)).toBe(false);
    expect(isExerciseMeasure(null)).toBe(false);
    expect(isExerciseMeasure("cardio")).toBe(false);
  });
});

describe("isWorkoutSetType", () => {
  it.each(["warmup", "drop", "failure"])("accepts the set type %s", (value) => {
    expect(isWorkoutSetType(value)).toBe(true);
  });

  it("recognizes an ordinary set as the absence of a specialized type", () => {
    expect(isWorkoutSetType(null)).toBe(false);
    expect(isWorkoutSetType(undefined)).toBe(false);
    expect(isWorkoutSetType("normal")).toBe(false);
  });
});
