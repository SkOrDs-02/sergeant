import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { EXERCISE_MEASURES } from "../workouts/measure.js";
import { PROGRAM_CATALOGUE } from "./catalogue.js";
import { programExercisePlan, programPlanForWorkoutItem } from "./plan.js";

const RUNS = { numRuns: 150 };

const exerciseIdArb = fc.oneof(
  fc.string(),
  fc.constantFrom(
    "plank",
    "farmers_walk",
    "constructor",
    "__proto__",
    "toString",
    "hasOwnProperty",
  ),
);

const exerciseArb = fc.option(
  fc.record(
    {
      id: fc.option(exerciseIdArb),
      measure: fc.oneof(fc.constantFrom(...EXERCISE_MEASURES), fc.string()),
      primaryGroup: fc.option(fc.string()),
      equipment: fc.array(fc.string(), { maxLength: 3 }),
    },
    { requiredKeys: [] },
  ),
);

describe("план вправи програми на довільній вправі", () => {
  it("не кидає і дає додатні скінченні числа", () => {
    const sessions = PROGRAM_CATALOGUE.flatMap((p) =>
      Object.values(p.sessions),
    );
    fc.assert(
      fc.property(
        fc.constantFrom(...sessions),
        exerciseArb,
        fc.option(fc.constantFrom(...EXERCISE_MEASURES), { nil: undefined }),
        (session, exercise, measure) => {
          const plan = programExercisePlan(session, exercise, measure);
          const nums =
            plan.kind === "time"
              ? [plan.sets, plan.secMin, plan.secMax]
              : [plan.sets, plan.repsMin, plan.repsMax];
          for (const n of nums) {
            expect(Number.isFinite(n) && n > 0).toBe(true);
          }
        },
      ),
      RUNS,
    );
  });

  it("привʼязка з довільним слотом і id не кидає", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constantFrom(...PROGRAM_CATALOGUE.map((p) => p.id)),
          fc.string(),
        ),
        fc.oneof(fc.integer({ min: -5, max: 20 }), fc.double()),
        exerciseArb,
        (programId, slot, exercise) => {
          const plan = programPlanForWorkoutItem({ programId, slot }, exercise);
          if (plan) expect(plan.sets).toBeGreaterThan(0);
        },
      ),
      RUNS,
    );
  });
});
