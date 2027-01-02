import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachmentTableResponse } from "@sergeant/shared";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";
import {
  buildTableRecord,
  rescaleTableWeights,
  setTableExercise,
  tableExerciseNames,
  tableNotice,
  tableSummary,
  tableWarnings,
  writeWorkoutTable,
  TABLE_LB_FACTOR,
} from "./tableAttachment";
import { AttachmentPrepError } from "./attachmentFiles";
import {
  countTableDuplicates,
  recordAttachmentWorkoutTable,
} from "../../../lib/chatActions/fizrukActions/attachmentWorkoutTable";

vi.mock(
  "../../../lib/chatActions/fizrukActions/attachmentWorkoutTable",
  async (original) => ({
    ...(await original<
      typeof import("../../../lib/chatActions/fizrukActions/attachmentWorkoutTable")
    >()),
    countTableDuplicates: vi.fn(() => 0),
    recordAttachmentWorkoutTable: vi.fn(),
  }),
);

function table(rows: string[][]): AttachmentTableResponse {
  return {
    source: "strong",
    header: [],
    rows,
    mapping: {
      columns: {
        date: 0,
        exercise: 1,
        setOrder: null,
        weight: 2,
        reps: 3,
        workoutName: null,
        duration: null,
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
}

beforeEach(() => {
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({});
  vi.useRealTimers();
});

describe("buildTableRecord", () => {
  it("reports duplicate workout days and skipped rows together", () => {
    const record = buildTableRecord(
      table([["2026-12-01 18:00:00", "Squat", "", "5"]]),
      0,
    );
    expect(tableNotice(record)).toBeNull();
    if (!record.data) throw new Error("Expected workout table data");
    expect(record.data.workouts[0]?.exercises[0]?.sets[0]?.weight).toBeNull();
    record.data.skippedRows = 1;
    vi.mocked(countTableDuplicates).mockReturnValueOnce(1);
    expect(tableNotice(record)).toBe(
      "За 1 день тренування вже є, його пропущу. 1 рядок без дати чи вправи пропустив.",
    );
  });

  it("does not summarize or save a draft with no recognized table", async () => {
    const record = {
      ...buildTableRecord(
        table([["2026-12-01 18:00:00", "Squat", "10", "5"]]),
        0,
      ),
      data: null,
    };
    const card = { record, state: "pending" as const, reviewed: true };
    expect(tableNotice(record)).toBeNull();
    expect(tableSummary(record)).toBe("");
    expect(tableWarnings(card)).toEqual([]);
    await expect(writeWorkoutTable(card)).rejects.toThrow(
      "not a workout table",
    );
  });

  it("одна картка на файл: усі тренування, спільне зіставлення вправ", () => {
    const record = buildTableRecord(
      table([
        ["2026-12-01 18:00:00", "Bench Press (Barbell)", "60", "10"],
        ["2026-12-01 18:00:00", "Bench Press (Barbell)", "70", "8"],
        ["2026-12-03 18:00:00", "Bench Press (Barbell)", "72.5", "6"],
        ["2026-12-03 18:00:00", "Невідома вправа зі шнуром", "", "15"],
      ]),
      2,
    );
    expect(record).toMatchObject({
      id: "t2",
      kind: "workout_table",
      sourceApp: "Strong",
      files: [2],
      status: "ok",
    });
    const data = record.data!;
    expect(data.workouts.map((w) => [w.date, w.startTime])).toEqual([
      ["2026-12-01", "18:00"],
      ["2026-12-03", "18:00"],
    ]);
    expect(tableSummary(record)).toBe("Тренувань: 2, підходів: 4");
    const names = tableExerciseNames(data);
    expect(names.map((n) => [n.name, n.uses])).toEqual([
      ["Bench Press (Barbell)", 2],
      ["Невідома вправа зі шнуром", 1],
    ]);
    expect(names[0]!.exercise.catalogId).toBe("bench_press_barbell");
    const card = { record, state: "pending" as const, reviewed: false };
    expect(tableWarnings(card)).toEqual(["1 вправу перевір"]);
  });

  it("вибір вправи міняє її в усіх тренуваннях, фунти перераховують вагу", () => {
    const record = buildTableRecord(
      table([
        ["2026-12-01 18:00:00", "Жимчик", "100", "5"],
        ["2026-12-02 18:00:00", "Жимчик", "100", "5"],
      ]),
      0,
    );
    const picked = setTableExercise(record.data!, "Жимчик", "squat_barbell");
    expect(picked.workouts.map((w) => w.exercises[0]!.catalogId)).toEqual([
      "squat_barbell",
      "squat_barbell",
    ]);
    const lb = rescaleTableWeights(picked, TABLE_LB_FACTOR);
    expect(lb.workouts[0]!.exercises[0]!.sets[0]!.weight).toBeCloseTo(
      45.359237,
      8,
    );
  });

  it("зберігає точність початкових фунтів у чернетці й округлює один раз при записі", async () => {
    const source = table([["2026-12-01 18:00:00", "Squat", "2.5", "5"]]);
    source.mapping.weightUnit = "lb";
    const record = buildTableRecord(source, 0);
    expect(record.data?.workouts[0]?.exercises[0]?.sets[0]?.weight).toBeCloseTo(
      1.133980925,
      8,
    );
    const write = vi.mocked(recordAttachmentWorkoutTable);
    write.mockReturnValueOnce({ written: 1, duplicates: 0, sets: 1 });
    await writeWorkoutTable({ record, state: "pending", reviewed: true });
    const saved = write.mock.lastCall?.[0];
    expect(saved?.workouts[0]?.exercises[0]?.sets[0]?.weight).toBe(1.13);
  });

  it("без підходів і понад 200 тренувань: зрозуміла відмова", () => {
    expect(() => buildTableRecord(table([["", "x", "1", "1"]]), 0)).toThrow(
      AttachmentPrepError,
    );
    const many = Array.from({ length: 201 }, (_, i) => {
      const d = new Date(2025, 0, 1 + i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return [`${key} 10:00:00`, "Squat", "100", "5"];
    });
    expect(() => buildTableRecord(table(many), 0)).toThrow(/201 тренувань/);
  });
});
