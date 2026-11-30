/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { describe, it, expect } from "vitest";
import type { WorkoutSet } from "@sergeant/fizruk-domain";
import { seedLiveSet } from "./setDoneFlag";

const warm = (weightKg: number, reps: number): WorkoutSet => ({
  weightKg,
  reps,
  setType: "warmup",
});
const work = (weightKg: number, reps: number): WorkoutSet => ({
  weightKg,
  reps,
});

describe("seedLiveSet: «було» минулої сесії", () => {
  // Минулого разу: розминка 40×10, далі робочі 60×8 і 70×8.
  const last = [warm(40, 10), work(60, 8), work(70, 8)];

  it("перший робочий рядок бере перший робочий підхід, не розминку", () => {
    const sets: WorkoutSet[] = [];
    expect(seedLiveSet(sets, "weight_reps", last)).toMatchObject({
      weightKg: 60,
      reps: 8,
      done: false,
    });
  });

  it("після розминки в рядках другий рядок бере перший робочий, а третій другий", () => {
    const afterWarm: WorkoutSet[] = [warm(0, 0)];
    expect(seedLiveSet(afterWarm, "weight_reps", last)).toMatchObject({
      weightKg: 60,
      reps: 8,
    });
    // Розминка без значень-джерела не рахується: беремо за рангом робочих.
    const afterOne: WorkoutSet[] = [
      { ...warm(0, 0) },
      { weightKg: 0, reps: 0 },
    ];
    expect(seedLiveSet(afterOne, "weight_reps", last)).toMatchObject({
      weightKg: 70,
      reps: 8,
    });
  });

  it("без минулої сесії й без зробленого рядка лишає порожній рядок", () => {
    expect(seedLiveSet([], "weight_reps", [])).toEqual({
      weightKg: 0,
      reps: 0,
      done: false,
    });
  });
});
