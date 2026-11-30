import { describe, expect, it } from "vitest";
import { applySetHabitSkip } from "./reducers.js";
import type { Habit, RoutineState } from "./types.js";

// 2026-06-08 — понеділок: тиждень 06-08..06-14.
function flexState(): RoutineState {
  const habit = {
    id: "h",
    name: "x",
    emoji: "check",
    recurrence: "flexible",
    startDate: "2026-01-01",
    weekdays: [],
    weeklyTargetHistory: [{ from: "2026-01-01", target: 2 }],
  } as unknown as Habit;
  return {
    habits: [habit],
    completions: { h: ["2026-06-08", "2026-06-09"] },
  } as unknown as RoutineState;
}

describe("applySetHabitSkip: restore", () => {
  it("без restore «зайвий» день гнучкої з добраною ціллю відмовляє", () => {
    const s = flexState();
    expect(applySetHabitSkip(s, "h", "2026-06-10", "sick")).toBe(s);
  });

  it("restore обходить гейт гнучкої звички", () => {
    const next = applySetHabitSkip(
      flexState(),
      "h",
      "2026-06-10",
      "sick",
      "n",
      {
        restore: true,
      },
    );
    expect(next.skips?.["h"]?.["2026-06-10"]?.reason).toBe("sick");
  });

  it("restore обходить гейт майбутнього дня", () => {
    const next = applySetHabitSkip(
      flexState(),
      "h",
      "2026-06-12",
      "sick",
      undefined,
      { restore: true, todayKey: "2026-06-10" },
    );
    expect(next.skips?.["h"]?.["2026-06-12"]).toBeTruthy();
  });
});
