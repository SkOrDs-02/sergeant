import { describe, expect, it } from "vitest";
import type { MeasureRecord } from "@sergeant/fizruk-domain/domain";
import {
  formatRecordPace,
  formatRecordTime,
  formatRecordValue,
  recordCaption,
} from "./measureRecordFormat";
import { buildMeasureRecordRows } from "./measureRecordRows";

const rec = (over: Partial<MeasureRecord>): MeasureRecord => ({
  measure: "time",
  dimension: "time",
  value: 0,
  at: null,
  weightKg: 0,
  bestPaceSecPerKm: null,
  bestPaceAt: null,
  bestPaceDistanceM: null,
  ...over,
});

describe("формат значення рекорду", () => {
  it("час: секунди до хвилини, далі хв:с", () => {
    expect(formatRecordTime(45)).toBe("45 с");
    expect(formatRecordTime(2700)).toBe("45:00");
  });
  it("дистанція: км з комою, нижче кілометра — метри", () => {
    expect(formatRecordValue(rec({ dimension: "distance", value: 8200 }))).toBe(
      "8,2 км",
    );
    expect(formatRecordValue(rec({ dimension: "distance", value: 40 }))).toBe(
      "40 м",
    );
  });
  it("повтори й темп", () => {
    expect(formatRecordValue(rec({ dimension: "reps", value: 25 }))).toBe(
      "25 повт.",
    );
    expect(formatRecordPace(330)).toBe("5:30 /км");
  });
  it("підпис за величиною", () => {
    expect(recordCaption(rec({ dimension: "time" }))).toBe("найдовший");
    expect(recordCaption(rec({ dimension: "distance" }))).toBe("найдалі");
  });
});

describe("buildMeasureRecordRows", () => {
  const workouts = [
    {
      startedAt: "2026-11-01T10:00:00Z",
      items: [
        {
          exerciseId: "plank",
          type: "time",
          measure: "time",
          nameUk: "Планка (запис)",
          sets: [{ weightKg: 0, reps: 0, durationSec: 60 }],
        },
      ],
    },
  ];
  it("назва з каталогу, запасна з запису", () => {
    const withCat = buildMeasureRecordRows(
      workouts,
      [{ id: "plank", measure: "time", name: { uk: "Планка" } }],
      {},
    );
    expect(withCat[0]?.name).toBe("Планка");
    const noCat = buildMeasureRecordRows(workouts, [], {});
    expect(noCat[0]?.name).toBe("Планка (запис)");
  });
  it("памʼять людини «вага × повтори» виводить вправу з групи", () => {
    const rows = buildMeasureRecordRows(
      workouts,
      [{ id: "plank", measure: "time", name: { uk: "Планка" } }],
      { plank: "weight_reps" },
    );
    expect(rows).toEqual([]);
  });
});
