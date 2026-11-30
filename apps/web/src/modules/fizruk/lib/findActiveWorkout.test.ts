import { describe, expect, it } from "vitest";
import type { Workout } from "@sergeant/fizruk-domain";
import { findActiveWorkout } from "./findActiveWorkout";

const w = (id: string, endedAt: string | null = null) =>
  ({ id, startedAt: "2026-01-01T10:00:00Z", endedAt }) as Workout;

describe("findActiveWorkout", () => {
  it("віддає тренування за вказівником, а не перше незавершене", () => {
    expect(findActiveWorkout([w("a"), w("b")], "b")?.id).toBe("b");
  });
  it("без вказівника або з вказівником на завершене - перше незавершене", () => {
    expect(findActiveWorkout([w("a", "x"), w("b")], null)?.id).toBe("b");
    expect(findActiveWorkout([w("a", "x"), w("b")], "a")?.id).toBe("b");
  });
  it("усе завершено - null", () => {
    expect(findActiveWorkout([w("a", "x")], "a")).toBeNull();
    expect(findActiveWorkout(undefined, null)).toBeNull();
  });
});
