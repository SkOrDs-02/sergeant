import { describe, expect, it } from "vitest";
import type { AttachmentTableResponse } from "@sergeant/shared";
import {
  tableDateToStrong,
  tableNumber,
  tableToStrongDraft,
} from "./strongTableRows";

function mapped(
  rows: string[][],
  patch: Partial<AttachmentTableResponse["mapping"]> = {},
): AttachmentTableResponse {
  return {
    source: "mapped",
    header: ["Дата", "Вправа", "Вага", "Повтори"],
    rows,
    mapping: {
      columns: {
        date: 0,
        exercise: 1,
        weight: 2,
        reps: 3,
        workoutName: null,
        duration: null,
        setOrder: null,
        distance: null,
        seconds: null,
        rpe: null,
      },
      weightUnit: "kg",
      distanceUnit: "m",
      dateOrder: "dmy",
      durationUnit: "min",
      ...patch,
    },
  };
}

describe("tableDateToStrong", () => {
  it("читає три порядки, час і Excel-серійну дату", () => {
    expect(tableDateToStrong("14.12.2026", "dmy")).toBe("2026-12-14 12:00:00");
    expect(tableDateToStrong("12/14/26 7:05", "mdy")).toBe(
      "2026-12-14 07:05:00",
    );
    expect(tableDateToStrong("2026-12-14 18:30:15", "ymd")).toBe(
      "2026-12-14 18:30:15",
    );
    expect(tableDateToStrong("46370", "ymd")).toBe("2026-12-14 00:00:00");
  });

  it("місяць словом: Hevy, англійська й українська", () => {
    expect(tableDateToStrong("14 Dec 2026, 18:02", "dmy")).toBe(
      "2026-12-14 18:02:00",
    );
    expect(tableDateToStrong("Dec 3, 2026", "mdy")).toBe("2026-12-03 12:00:00");
    expect(tableDateToStrong("3 груд. 2026", "dmy")).toBe(
      "2026-12-03 12:00:00",
    );
    expect(tableDateToStrong("3 Foo 2026", "dmy")).toBeNull();
  });

  it("неіснуючий день і сміття дають null", () => {
    expect(tableDateToStrong("31.02.2026", "dmy")).toBeNull();
    expect(tableDateToStrong("вчора", "dmy")).toBeNull();
  });
});

describe("tableNumber", () => {
  it("кома, пробіли й одиниці", () => {
    expect(tableNumber("62,5 кг")).toBe("62.5");
    expect(tableNumber("1 000")).toBe("1000");
    expect(tableNumber("—")).toBe("");
  });
});

describe("tableToStrongDraft", () => {
  it("групує за днем, номерує підходи, пропускає рядки без дати", () => {
    const { draft, skippedRows } = tableToStrongDraft(
      mapped([
        ["01.12.2026", "Жим лежачи", "60", "10"],
        ["01.12.2026", "Жим лежачи", "62,5", "8"],
        ["01.12.2026", "Присід", "100", "5"],
        ["", "Присід", "100", "5"],
        ["03.12.2026", "Присід", "105", "5"],
      ]),
    );
    expect(skippedRows).toBe(1);
    expect(draft.workouts).toHaveLength(2);
    const first = draft.workouts.find((w) =>
      w.strongDate.startsWith("2026-12-01"),
    )!;
    const bench = first.items.find((i) => i.strongName === "Жим лежачи")!;
    expect(bench.sets.map((s) => [s.setOrder, s.weightKg, s.reps])).toEqual([
      [1, 60, 10],
      [2, 62.5, 8],
    ]);
    expect(draft.setCount).toBe(4);
  });

  it("фунти й хвилини тривалості", () => {
    const t = mapped([["01.12.2026", "Deadlift", "225", "5", "45"]], {
      weightUnit: "lb",
    });
    t.mapping.columns.duration = 4;
    const { draft } = tableToStrongDraft(t);
    const w = draft.workouts[0]!;
    expect(w.items[0]!.sets[0]!.weightKg).toBeCloseTo(102.06, 1);
    expect(
      (new Date(w.endedAt).getTime() - new Date(w.startedAt).getTime()) / 60000,
    ).toBe(45);
  });

  it("експорт Strong: номери W і Rest Timer як у Фізруку", () => {
    const t: AttachmentTableResponse = {
      source: "strong",
      header: [],
      rows: [
        ["2026-12-01 18:00:00", "Вечір", "1h 5m", "Squat", "W", "40", "8"],
        ["2026-12-01 18:00:00", "Вечір", "1h 5m", "Squat", "1", "100", "5"],
        [
          "2026-12-01 18:00:00",
          "Вечір",
          "1h 5m",
          "Squat",
          "Rest Timer",
          "",
          "",
        ],
      ],
      mapping: {
        columns: {
          date: 0,
          workoutName: 1,
          duration: 2,
          exercise: 3,
          setOrder: 4,
          weight: 5,
          reps: 6,
          distance: null,
          seconds: null,
          rpe: null,
        },
        weightUnit: "kg",
        distanceUnit: "m",
        dateOrder: "ymd",
        durationUnit: "text",
      },
    };
    const { draft } = tableToStrongDraft(t);
    const sets = draft.workouts[0]!.items[0]!.sets;
    expect(sets.map((s) => s.setType ?? "normal")).toEqual([
      "warmup",
      "normal",
    ]);
    expect(draft.skippedRestTimerRows).toBe(1);
    expect(draft.workouts[0]!.note).toBe("Вечір");
  });

  it("таблиця типу Hevy з мапою, яку дала модель (живий виклик 2026-12-14)", () => {
    const t: AttachmentTableResponse = {
      source: "mapped",
      header: [],
      rows: [
        [
          "Push",
          "14 Dec 2026, 18:02",
          "14 Dec 2026, 19:10",
          "Bench Press (Barbell)",
          "0",
          "warmup",
          "95",
          "10",
          "",
          "",
          "",
        ],
        [
          "Push",
          "14 Dec 2026, 18:02",
          "14 Dec 2026, 19:10",
          "Bench Press (Barbell)",
          "1",
          "normal",
          "185",
          "6",
          "",
          "",
          "8",
        ],
      ],
      mapping: {
        columns: {
          date: 1,
          exercise: 3,
          workoutName: 0,
          duration: null,
          setOrder: 4,
          weight: 6,
          reps: 7,
          distance: 8,
          seconds: 9,
          rpe: 10,
        },
        weightUnit: "lb",
        distanceUnit: "mi",
        dateOrder: "dmy",
        durationUnit: "sec",
      },
    };
    const { draft, skippedRows } = tableToStrongDraft(t);
    expect(skippedRows).toBe(0);
    expect(draft.workouts).toHaveLength(1);
    const sets = draft.workouts[0]!.items[0]!.sets;
    expect(sets.map((s) => Math.round(s.weightKg))).toEqual([43, 84]);
    expect(sets[1]!.rpe).toBe(8);
  });
});
