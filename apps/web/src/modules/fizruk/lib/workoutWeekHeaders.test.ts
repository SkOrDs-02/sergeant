import { afterEach, describe, expect, it, vi } from "vitest";
import type { Workout } from "@sergeant/fizruk-domain";
import { workoutWeekHeaders } from "./workoutWeekHeaders";

const ORIGINAL_TZ = process.env["TZ"];

afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env["TZ"];
  else process.env["TZ"] = ORIGINAL_TZ;
  vi.useRealTimers();
});

const fullSets = [1, 2, 3].map(() => ({ weightKg: 60, reps: 5 }));

function workout(id: string, start: Date, minutes: number): Workout {
  return {
    id,
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + minutes * 60_000).toISOString(),
    items: [
      {
        id: `${id}_i`,
        exerciseId: "bench",
        nameUk: "Жим",
        primaryGroup: "chest",
        musclesPrimary: [],
        musclesSecondary: [],
        type: "strength",
        sets: fullSets,
      },
    ],
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
  };
}

describe.each(["Europe/Kyiv", "UTC", "America/Los_Angeles"])(
  "workoutWeekHeaders (пояс %s)",
  (tz) => {
    it("тренування нд 23:30 → пн 00:30 стоїть у поточному тижні і рахується в «N з 2»", () => {
      process.env["TZ"] = tz;
      // Понеділок 2025-03-10 за годинником пристрою.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2025, 2, 11, 12, 0, 0));
      const crossing = workout("cross", new Date(2025, 2, 9, 23, 30, 0), 60);
      const earlier = workout("earlier", new Date(2025, 2, 5, 9, 0, 0), 45);
      const headers = workoutWeekHeaders([crossing, earlier]);
      expect(headers.get("cross")).toBe("Цей тиждень · занять 1 · ціль 2");
      expect(headers.get("earlier")).toBe("Тиждень з 3 бер.");
    });

    it("підзаголовок один на тиждень", () => {
      process.env["TZ"] = tz;
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2025, 2, 12, 12, 0, 0));
      const a = workout("a", new Date(2025, 2, 12, 9, 0, 0), 45);
      const b = workout("b", new Date(2025, 2, 10, 9, 0, 0), 45);
      const headers = workoutWeekHeaders([a, b]);
      expect(headers.size).toBe(1);
      expect(headers.get("a")).toBe("Цей тиждень · занять 2 · ціль 2");
    });
  },
);
