import { describe, expect, it } from "vitest";
import type { Workout, WorkoutItem } from "../domain/types";
import { EXERCISES, MUSCLES_UK } from "../data/index";
import { computeRecoveryBy } from "./recoveryCompute";
import { recoveryConflictsForExercise } from "./recoveryConflict";

const NOW = Date.parse("2026-12-15T12:00:00Z");

function workout(items: Partial<WorkoutItem>[]): Partial<Workout> {
  return {
    startedAt: "2026-12-15T09:00:00Z",
    endedAt: "2026-12-15T10:00:00Z",
    items: items as WorkoutItem[],
  };
}

const stretch: Partial<WorkoutItem> = {
  primaryGroup: "mobility",
  type: "time",
  measure: "time",
  musclesPrimary: ["hamstrings", "gluteus_maximus"],
  musclesSecondary: ["calves"],
  sets: [{ weightKg: 0, reps: 0, durationSec: 600 }],
};

const curl: Partial<WorkoutItem> = {
  primaryGroup: "hamstrings",
  type: "strength",
  musclesPrimary: ["hamstrings"],
  musclesSecondary: ["calves"],
  sets: [{ weightKg: 40, reps: 10 }],
};

describe("mobility in recovery", () => {
  it("leaves every muscle untouched after a mobility-only workout", () => {
    expect(computeRecoveryBy([workout([stretch])], MUSCLES_UK, NOW)).toEqual(
      computeRecoveryBy([], MUSCLES_UK, NOW),
    );
  });

  it("counts the strength part of a mixed workout as before", () => {
    expect(
      computeRecoveryBy([workout([curl, stretch])], MUSCLES_UK, NOW),
    ).toEqual(computeRecoveryBy([workout([curl])], MUSCLES_UK, NOW));
  });

  const catalogMobility = EXERCISES.filter(
    (ex) => ex.primaryGroup === "mobility",
  );

  it("has catalog mobility entries to check", () => {
    expect(catalogMobility.length).toBeGreaterThan(0);
  });

  it.each(catalogMobility.map((ex) => [ex.id, ex] as const))(
    "%s neither loads recovery nor warns on fatigued muscles",
    (_id, ex) => {
      const item: Partial<WorkoutItem> = {
        exerciseId: ex.id,
        primaryGroup: "mobility",
        type: "time",
        measure: "time",
        musclesPrimary: ex.muscles?.primary ?? [],
        musclesSecondary: ex.muscles?.secondary ?? [],
        sets: [{ weightKg: 0, reps: 0, durationSec: 600 }],
      };
      expect(computeRecoveryBy([workout([item])], MUSCLES_UK, NOW)).toEqual(
        computeRecoveryBy([], MUSCLES_UK, NOW),
      );
      const allRed = Object.fromEntries(
        Object.keys(MUSCLES_UK).map((m) => [m, { status: "red" as const }]),
      );
      expect(recoveryConflictsForExercise(ex, allRed).hasWarning).toBe(false);
    },
  );
});
