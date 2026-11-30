// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultRoutineState } from "@sergeant/routine-domain";

import { setHabitSkip } from "./routineStorage";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "./sqliteReader";

const state = {
  ...defaultRoutineState(),
  habits: [
    {
      id: "h1",
      name: "Вода",
      recurrence: "daily" as const,
      startDate: "2026-01-01",
    },
  ],
};

beforeEach(() => {
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T12:00:00"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("setHabitSkip: межа «сьогодні» пристрою", () => {
  it("«не зміг» на майбутній день відхиляється (той самий обʼєкт стану)", () => {
    const next = setHabitSkip(state, "h1", "2026-04-23", "sick");
    expect(next).toBe(state);
  });

  it("«не зміг» на сьогодні приймається", () => {
    const next = setHabitSkip(state, "h1", "2026-04-22", "sick");
    expect(next.skips?.["h1"]?.["2026-04-22"]?.reason).toBe("sick");
  });
});
