import { describe, expect, it } from "vitest";
import type { MuscleState } from "../domain/types.js";
import {
  isMuscleInjured,
  selectTrainedMuscleGroups,
} from "./trainedMuscleGroups.js";

function state(
  id: string,
  status: MuscleState["status"],
  daysSince: number | null,
): MuscleState {
  return {
    id,
    label: id,
    lastAt: daysSince == null ? null : 1,
    daysSince,
    load7d: 0,
    fatigue: 0,
    status,
  };
}

const by = (...states: MuscleState[]) =>
  Object.fromEntries(states.map((s) => [s.id, s]));

describe("selectTrainedMuscleGroups", () => {
  it("не називає відновленим мʼяз без історії", () => {
    expect(
      selectTrainedMuscleGroups(by(state("biceps", "green", null)), new Set()),
    ).toEqual([]);
  });

  it("зводить мʼязи групи до найгіршого статусу й останньої дати", () => {
    const [group, ...rest] = selectTrainedMuscleGroups(
      by(state("latissimus_dorsi", "green", 6), state("rhomboids", "red", 1)),
      new Set(),
    );
    expect(rest).toEqual([]);
    expect(group).toMatchObject({
      id: "upper-back",
      status: "red",
      daysSince: 1,
    });
  });

  it("ставить найдавніші групи першими", () => {
    const ids = selectTrainedMuscleGroups(
      by(state("biceps", "green", 5), state("quadriceps", "green", 9)),
      new Set(),
    ).map((g) => g.id);
    expect(ids).toEqual(["quadriceps", "biceps"]);
  });

  it("прибирає групу з позначкою болю, хоч id мʼяза інший", () => {
    expect(
      selectTrainedMuscleGroups(
        by(state("pectoralis_major", "green", 7)),
        new Set(["chest"]),
      ),
    ).toEqual([]);
  });
});

describe("isMuscleInjured", () => {
  it("звіряє доменний id з атласною позначкою", () => {
    expect(isMuscleInjured("pectoralis_major", new Set(["chest"]))).toBe(true);
    expect(isMuscleInjured("biceps", new Set(["chest"]))).toBe(false);
  });
});
