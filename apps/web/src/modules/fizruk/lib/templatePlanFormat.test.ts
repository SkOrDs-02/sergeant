import { describe, expect, it } from "vitest";
import type { TemplateExercisePlan } from "@sergeant/fizruk-domain/domain";
import { formatTemplatePlan } from "./templatePlanFormat";

const reps = (over: Partial<TemplateExercisePlan> = {}) =>
  ({
    kind: "reps",
    sets: 3,
    repsMin: 8,
    repsMax: 8,
    weightKg: 80,
    weightMinKg: 80,
    weightsKg: [80, 80, 80],
    sourceWorkoutId: null,
    ...over,
  }) as TemplateExercisePlan;

describe("formatTemplatePlan", () => {
  it("однакова вага: «3 × 8 · 80 кг»", () => {
    expect(formatTemplatePlan(reps())).toBe("3 × 8 · 80 кг");
  });

  it("піраміда: діапазон ваг і повторів", () => {
    expect(
      formatTemplatePlan(
        reps({
          repsMin: 6,
          repsMax: 8,
          weightMinKg: 60,
          weightsKg: [60, 70, 80],
        }),
      ),
    ).toBe("3 × 6–8 · 60–80 кг");
  });

  it("власна вага без «кг», час із секундами", () => {
    expect(formatTemplatePlan(reps({ weightKg: 0, weightMinKg: 0 }))).toBe(
      "3 × 8",
    );
    expect(
      formatTemplatePlan({
        kind: "time",
        sets: 3,
        secMin: 45,
        secMax: 45,
        weightKg: 0,
        weightMinKg: 0,
        weightsKg: [0, 0, 0],
        sourceWorkoutId: null,
      }),
    ).toBe("3 × 45 с");
  });
});
