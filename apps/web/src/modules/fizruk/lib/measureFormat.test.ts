import { describe, expect, it } from "vitest";

import {
  formatClockMinSec,
  formatDistanceHuman,
  formatMeasureSets,
  formatSetSeconds,
  formatSetSecondsBare,
  formatSetValues,
  joinDuration,
  splitDuration,
} from "./measureFormat";

describe("formatMeasureSets — підсумок вправи за типом виміру", () => {
  it("три однакові утримання — «3 × 30 с»", () => {
    expect(
      formatMeasureSets({
        type: "time",
        measure: "time",
        sets: [
          { weightKg: 0, reps: 0, durationSec: 30 },
          { weightKg: 0, reps: 0, durationSec: 30 },
          { weightKg: 0, reps: 0, durationSec: 30 },
        ],
      }),
    ).toBe("3 × 30 с");
  });

  it("незараховані рядки не друкуються, різні значення — через кому", () => {
    expect(
      formatMeasureSets({
        type: "time",
        measure: "time",
        sets: [
          { weightKg: 0, reps: 0, durationSec: 30 },
          { weightKg: 0, reps: 0, durationSec: 45 },
          { weightKg: 0, reps: 0 },
        ],
      }),
    ).toBe("30 с, 45 с");
  });

  it("дистанція — «3 × 400 м»", () => {
    expect(
      formatMeasureSets({
        type: "distance",
        measure: "distance_time",
        sets: [1, 2, 3].map(() => ({
          weightKg: 0,
          reps: 0,
          distanceM: 400,
          durationSec: 0,
        })),
      }),
    ).toBe("3 × 400\u202Fм");
  });

  it("вага × дистанція — вага однією приміткою", () => {
    expect(
      formatMeasureSets({
        type: "distance",
        measure: "weight_distance",
        sets: [
          { weightKg: 24, reps: 0, distanceM: 40 },
          { weightKg: 24, reps: 0, distanceM: 40 },
        ],
      }),
    ).toBe("2 × 40\u202Fм · 24 кг");
  });

  it("один забіг із часом — «5 км за 25:00»", () => {
    expect(
      formatMeasureSets({
        type: "distance",
        measure: "distance_time",
        sets: [{ weightKg: 0, reps: 0, distanceM: 5000, durationSec: 1500 }],
      }),
    ).toBe("5\u202Fкм за 25:00");
  });

  it("лише повтори — без «0×»", () => {
    expect(
      formatMeasureSets({
        type: "strength",
        measure: "reps",
        sets: [
          { weightKg: 0, reps: 12 },
          { weightKg: 0, reps: 10 },
        ],
      }),
    ).toBe("12, 10");
  });

  it("порожньо — «—»; вага × повтори і старі записи — null (свій формат)", () => {
    expect(formatMeasureSets({ type: "time", measure: "time", sets: [] })).toBe(
      "—",
    );
    expect(
      formatMeasureSets({ type: "strength", sets: [{ weightKg: 1, reps: 1 }] }),
    ).toBeNull();
    expect(formatMeasureSets({ type: "time", durationSec: 90 })).toBeNull();
  });
});

describe("підхід для людини", () => {
  it("5400 м і 1935 с — «5,4 км за 32:15»", () => {
    expect(
      formatMeasureSets({
        type: "distance",
        measure: "distance_time",
        sets: [{ weightKg: 0, reps: 0, distanceM: 5400, durationSec: 1935 }],
      }),
    ).toBe("5,4\u202Fкм за 32:15");
  });

  it("планка: до 2 хв секунди, від 2 хв — «2:00»", () => {
    expect(formatSetSeconds(90)).toBe("90 с");
    expect(formatSetSeconds(120)).toBe("2:00");
    expect(formatSetSecondsBare(119)).toBe("119");
    expect(formatSetSecondsBare(150)).toBe("2:30");
  });

  it("значення для aria ✓", () => {
    expect(
      formatSetValues(
        { weightKg: 0, reps: 0, distanceM: 5400, durationSec: 1920 },
        "distance_time",
      ),
    ).toBe("5,4\u202Fкм за 32:00");
  });
});

describe("кардіо для людини", () => {
  it("хв:с і км з комою", () => {
    expect(formatClockMinSec(2700)).toBe("45:00");
    expect(formatClockMinSec(330)).toBe("5:30");
    expect(formatDistanceHuman(5200)).toBe("5,2\u202Fкм");
    expect(formatDistanceHuman(800)).toBe("800\u202Fм");
  });

  it("поділ і склейка секунд", () => {
    expect(splitDuration(2730)).toEqual({ min: 45, sec: 30 });
    expect(joinDuration(45, 30)).toBe(2730);
    expect(joinDuration(1, 90)).toBe(150);
  });
});
