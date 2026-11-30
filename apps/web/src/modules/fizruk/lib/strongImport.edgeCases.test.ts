import { describe, expect, it } from "vitest";

import { EMPTY_FIZRUK_DUAL_WRITE_STATE } from "./fizrukDualWriteState";
import type { FizrukDualWriteState } from "./sqliteWriter/diff";
import {
  buildStrongImportState,
  matchStrongExercises,
  parseStrongWeightCsv,
  parseStrongWorkoutCsv,
} from "./strongImport";

const H =
  "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,RPE";

function build(
  csv: string,
  prev: FizrukDualWriteState = EMPTY_FIZRUK_DUAL_WRITE_STATE,
) {
  const draft = parseStrongWorkoutCsv(csv, "kg");
  return {
    draft,
    result: buildStrongImportState(
      prev,
      draft,
      matchStrongExercises(draft),
      { Bench: "bench_press_barbell", Plank: "plank", Run: "running" },
      "user-a",
    ),
  };
}

describe("Strong CSV: крайні випадки", () => {
  it("повторний блок тієї самої вправи додає підходи, а не затирає", () => {
    const { draft, result } = build(
      [
        H,
        "2024-03-04 07:00:00,Push,60m,Bench,1,60,5,,,",
        "2024-03-04 07:00:00,Push,60m,Bench,2,60,5,,,",
        "2024-03-04 07:00:00,Push,60m,Plank,1,0,0,,30,",
        "2024-03-04 07:00:00,Push,60m,Bench,1,50,8,,,",
      ].join("\n"),
    );
    const bench = draft.workouts[0]!.items.find(
      (i) => i.strongName === "Bench",
    )!;
    expect(bench.sets).toHaveLength(3);
    expect(draft.setCount).toBe(4);
    expect(result.importedSetCount).toBe(4);
    expect(result.next.workouts[0]!.items[0]!.sets).toHaveLength(3);
  });

  it("збіг startedAt не видаляє нативне тренування", () => {
    const { draft } = build(
      [H, "2024-03-04 07:00:00,Push,60m,Bench,1,60,5,,,"].join("\n"),
    );
    const native = {
      id: "native-1",
      startedAt: draft.workouts[0]!.startedAt,
      endedAt: null,
      items: [],
      groups: [],
      warmup: null,
      cooldown: null,
      note: "моє",
      wellbeing: null,
    };
    const { result } = build(
      [H, "2024-03-04 07:00:00,Push,60m,Bench,1,60,5,,,"].join("\n"),
      { ...EMPTY_FIZRUK_DUAL_WRITE_STATE, workouts: [native] },
    );
    expect(result.next.workouts.map((w) => w.id)).toContain("native-1");
    expect(result.next.workouts).toHaveLength(2);
  });

  it("Set Order W/D/F мапиться на тип підходу, сміття пропускається без падіння", () => {
    const { draft, result } = build(
      [
        H,
        "2024-03-04 07:00:00,Push,60m,Bench,W,20,10,,,",
        "2024-03-04 07:00:00,Push,60m,Bench,1,60,5,,,",
        "2024-03-04 07:00:00,Push,60m,Bench,D,40,8,,,",
        "2024-03-04 07:00:00,Push,60m,Bench,F,60,3,,,",
        "2024-03-04 07:00:00,Push,60m,Bench,???,60,3,,,",
      ].join("\n"),
    );
    expect(draft.skippedInvalidRows).toBe(1);
    expect(draft.setCount).toBe(4);
    const sets = result.next.workouts[0]!.items[0]!.sets!;
    expect(sets.map((s) => s["setType"])).toEqual([
      "warmup",
      undefined,
      "drop",
      "failure",
    ]);
    expect(result.importedSetCount).toBe(4);
  });

  it("тривалість 1:05:00 і 5:30 читається", () => {
    const a = parseStrongWorkoutCsv(
      [H, "2024-03-04 07:00:00,Push,1:05:00,Bench,1,60,5,,,"].join("\n"),
      "kg",
    );
    const w = a.workouts[0]!;
    expect(Date.parse(w.endedAt) - Date.parse(w.startedAt)).toBe(3900_000);
    const b = parseStrongWorkoutCsv(
      [H, "2024-03-04 07:00:00,Push,5:30,Bench,1,60,5,,,"].join("\n"),
      "kg",
    );
    const w2 = b.workouts[0]!;
    expect(Date.parse(w2.endedAt) - Date.parse(w2.startedAt)).toBe(330_000);
  });

  it("зайві колонки в заголовку не відхиляють файл", () => {
    const csv = [
      "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE",
      "2024-03-04 07:00:00,Push,60m,Bench,1,60,5,,,n,wn,8",
    ].join("\n");
    const draft = parseStrongWorkoutCsv(csv, "kg");
    expect(draft.setCount).toBe(1);
    expect(draft.workouts[0]!.items[0]!.sets[0]!.rpe).toBe(8);
    expect(() => parseStrongWorkoutCsv("Date,Workout Name\n1,2", "kg")).toThrow(
      /header is unknown/,
    );
    const w = parseStrongWeightCsv(
      "Date,Measurement Type,Value,Unit,Source,Extra\n2024-03-04 07:00:00,Weight,80,kg,x,y",
      "user-a",
    );
    expect(w.measurements[0]!["weightKg"]).toBe(80);
  });

  it("відʼємна вага обнуляється", () => {
    const draft = parseStrongWorkoutCsv(
      [H, "2024-03-04 07:00:00,Push,60m,Bench,1,-20,5,,,"].join("\n"),
      "kg",
    );
    expect(draft.workouts[0]!.items[0]!.sets[0]!.weightKg).toBe(0);
  });

  it("дробова дистанція не округлюється при імпорті й рахується", () => {
    const { draft, result } = build(
      [H, "2024-03-04 07:00:00,Run,30m,Run,1,0,0,5.2,1500,"].join("\n"),
    );
    expect(draft.fractionalDistanceRows).toBe(1);
    expect(result.next.workouts[0]!.items[0]!.sets![0]!["distanceM"]).toBe(5.2);
  });
});
