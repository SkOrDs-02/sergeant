import { describe, expect, it } from "vitest";

import { EMPTY_FIZRUK_DUAL_WRITE_STATE } from "./fizrukDualWriteState";
import {
  buildStrongImportState,
  guessStrongDistanceUnit,
  matchStrongExercises,
  parseStrongWorkoutCsv,
  scanStrongDistances,
  type StrongDistanceUnit,
} from "./strongImport";
import { strongDistanceToMeters } from "./strongDistanceUnit";

const H =
  "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,RPE";
const RUN_CSV = [
  H,
  "2024-03-04 07:00:00,Run,30m,Run,1,0,0,5.2,1500,",
  "2024-03-04 07:00:00,Run,30m,Run,Rest Timer,0,0,0,60,",
  "2024-03-05 07:00:00,Run,30m,Run,1,0,0,3.0,1100,",
].join("\n");

function firstSetDistance(csv: string, unit: StrongDistanceUnit) {
  const draft = parseStrongWorkoutCsv(csv, "kg", unit);
  const result = buildStrongImportState(
    EMPTY_FIZRUK_DUAL_WRITE_STATE,
    draft,
    matchStrongExercises(draft),
    { Run: "running" },
    "user-a",
  );
  return { draft, result };
}

describe("Strong CSV: одиниця дистанції", () => {
  it("кілометри: 5,2 → 5200 м, без втрати дробу", () => {
    const { draft, result } = firstSetDistance(RUN_CSV, "km");
    const set = draft.workouts[0]!.items[0]!.sets[0]!;
    expect(set.distanceM).toBe(5200);
    const stored = result.next.workouts.find(
      (w) => w.startedAt === draft.workouts[0]!.startedAt,
    )!;
    expect(stored.items[0]!.sets![0]!["distanceM"]).toBe(5200);
    expect(Number.isInteger(stored.items[0]!.sets![0]!["distanceM"])).toBe(
      true,
    );
  });

  it("милі: 3 → 4828 м (округлення до метра)", () => {
    const { draft } = firstSetDistance(RUN_CSV, "mi");
    expect(draft.workouts[1]!.items[0]!.sets[0]!.distanceM).toBe(4828);
    expect(draft.workouts[0]!.items[0]!.sets[0]!.distanceM).toBe(8369);
  });

  it("метри: ціле значення як є, дріб округлюється до метра", () => {
    const { draft } = firstSetDistance(RUN_CSV, "m");
    expect(draft.workouts[0]!.items[0]!.sets[0]!.distanceM).toBe(5);
    expect(draft.workouts[1]!.items[0]!.sets[0]!.distanceM).toBe(3);
    expect(strongDistanceToMeters(1500, "m")).toBe(1500);
    expect(strongDistanceToMeters(-2, "km")).toBe(0);
  });

  it("файл без дистанцій: сканер нічого не повертає, підходи без метрів", () => {
    const csv = [H, "2024-03-04 07:00:00,Push,60m,Bench,1,60,5,0,0,"].join(
      "\n",
    );
    expect(scanStrongDistances(csv)).toEqual([]);
    const draft = parseStrongWorkoutCsv(csv, "kg", "km");
    expect(draft.workouts[0]!.items[0]!.sets[0]!.distanceM).toBe(0);
    expect(draft.workouts[0]!.items[0]!.type).toBe("strength");
  });

  it("сканер бере сирі значення підходів, без таймерів, і мовчить на битому файлі", () => {
    expect(scanStrongDistances(RUN_CSV)).toEqual([5.2, 3]);
    expect(scanStrongDistances("Date,Title\n1,2")).toEqual([]);
  });

  it("евристика дефолту", () => {
    expect(guessStrongDistanceUnit([5.2, 3])).toBe("km");
    expect(guessStrongDistanceUnit([0.8, 1.25, 10])).toBe("km");
    expect(guessStrongDistanceUnit([400, 1500, 800])).toBe("m");
    expect(guessStrongDistanceUnit([40, 20])).toBe("m");
    expect(guessStrongDistanceUnit([150.5, 200.5, 300])).toBe("m");
    expect(guessStrongDistanceUnit([])).toBe("m");
  });

  it("повторний імпорт того самого файла з тією ж одиницею ідемпотентний", () => {
    const draft = parseStrongWorkoutCsv(RUN_CSV, "kg", "km");
    const matches = matchStrongExercises(draft);
    const first = buildStrongImportState(
      EMPTY_FIZRUK_DUAL_WRITE_STATE,
      draft,
      matches,
      { Run: "running" },
      "user-a",
    );
    const again = parseStrongWorkoutCsv(RUN_CSV, "kg", "km");
    const second = buildStrongImportState(
      first.next,
      again,
      matchStrongExercises(again),
      { Run: "running" },
      "user-a",
    );
    expect(second.next.workouts).toHaveLength(2);
    expect(second.next.workouts).toEqual(first.next.workouts);
  });
});
