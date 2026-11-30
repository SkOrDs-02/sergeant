import { describe, expect, it } from "vitest";
import { forecastFullRecoveryByDate } from "./recoveryForecast";

describe("forecastFullRecoveryByDate", () => {
  it("повертає дату для мʼяза після навантаження", () => {
    const musclesUk = { biceps: "Біцепс" };
    const workouts = [
      {
        startedAt: new Date().toISOString(),
        items: [
          {
            type: "strength",
            musclesPrimary: ["biceps"],
            musclesSecondary: [],
            sets: [{ weightKg: 20, reps: 10 }],
          },
        ],
      },
    ];
    const out = forecastFullRecoveryByDate(workouts as never, musclesUk);
    expect(out["biceps"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("forecastFullRecoveryByDate — самопочуття", () => {
  it("поганий сон (свіжий) відсуває дату повного відновлення", () => {
    const now = Date.parse("2026-11-25T10:00:00Z");
    const workouts = [
      {
        startedAt: new Date(now - 24 * 3600_000).toISOString(),
        items: [
          {
            type: "strength" as const,
            musclesPrimary: ["biceps"],
            sets: [{ weightKg: 40, reps: 10 }],
          } as never,
        ],
      },
    ];
    const plain = forecastFullRecoveryByDate(workouts, { biceps: "Б" }, now);
    const bad = forecastFullRecoveryByDate(workouts, { biceps: "Б" }, now, [
      { at: new Date(now - 3600_000).toISOString(), sleepHours: 3 },
    ]);
    expect(Date.parse(bad["biceps"] ?? "")).toBeGreaterThanOrEqual(
      Date.parse(plain["biceps"] ?? ""),
    );
  });
});
