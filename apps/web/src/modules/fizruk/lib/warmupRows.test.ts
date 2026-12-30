import { describe, expect, it } from "vitest";
import type { WorkoutSet } from "@sergeant/fizruk-domain";
import { buildWarmupSteps } from "@sergeant/fizruk-domain";
import {
  hasPendingWarmup,
  planWarmupRows,
  stepsAfterDoneWarmup,
} from "./warmupRows";

const item = { type: "strength" } as const;
const work = (done = false): WorkoutSet => ({ weightKg: 80, reps: 8, done });
const warm = (weightKg: number, done = false): WorkoutSet => ({
  weightKg,
  reps: 5,
  done,
  setType: "warmup",
});

describe("planWarmupRows", () => {
  const steps = buildWarmupSteps(80);

  it("ставить розминку перед робочими, незробленою", () => {
    const out = planWarmupRows([work(), work()], steps, item);
    expect(out.sets.map((s) => s.weightKg)).toEqual([20, 30, 50, 65, 80, 80]);
    expect(out.sets[0]).toEqual({
      weightKg: 20,
      reps: 10,
      setType: "warmup",
      done: false,
    });
    expect(out.origin).toEqual([null, null, null, null, 0, 1]);
  });

  it("замінює лише незроблену розминку", () => {
    const sets = [warm(20, true), warm(30), work(true), work()];
    const out = planWarmupRows(sets, steps.slice(2), item);
    expect(out.sets.map((s) => s.weightKg)).toEqual([20, 50, 65, 80, 80]);
    expect(out.origin).toEqual([0, null, null, 2, 3]);
  });

  it("порожній вибір прибирає незроблену розминку", () => {
    const sets = [warm(20), work()];
    expect(hasPendingWarmup(sets, item)).toBe(true);
    const out = planWarmupRows(sets, [], item);
    expect(out.sets).toEqual([work()]);
    expect(hasPendingWarmup(out.sets, item)).toBe(false);
  });

  it("без робочих рядків додає в кінець", () => {
    expect(planWarmupRows([], steps, item).sets).toHaveLength(4);
  });

  it("після зробленої розминки лишає важчі кроки", () => {
    const left = stepsAfterDoneWarmup(steps, [warm(30, true), work()], item);
    expect(left.map((s) => s.weightKg)).toEqual([50, 65]);
  });
});
