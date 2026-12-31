// Status: Active
import { describe, expect, it } from "vitest";

import type { Workout, WorkoutItem, WorkoutSet } from "../types.js";
import { PROGRAM_CATALOGUE } from "./catalogue.js";
import { resolveProgramCursor } from "./cursor.js";
import type { TrainingProgramDef } from "./types.js";
import {
  isLighterWeekOffered,
  lighterWeekSets,
  parseProgramRun,
  PROGRAM_WEEKS_EPOCH,
  programWeightChanges,
  resolveProgramProgress,
  resolveProgramWeek,
  startProgramRun,
} from "./week.js";

const program = PROGRAM_CATALOGUE.find((p) => p.id === "starting_strength")!;
const perWeek = program.schedule.length;
const START = "2027-01-04T08:00:00.000Z";
const DAY = 86_400_000;

function session(index: number, over: { reps?: number; from?: string } = {}) {
  const startedAt = Date.parse(over.from ?? START) + index * DAY;
  const minutes = over.reps === 0 ? 5 : 40;
  return {
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date(startedAt + minutes * 60_000).toISOString(),
    items: [
      {
        type: "strength",
        sets: Array.from({ length: 3 }, () => ({
          weightKg: 60,
          reps: over.reps ?? 5,
        })),
      },
    ],
    programRef: { programId: program.id, slot: index % perWeek },
  };
}
const sessions = (n: number) => Array.from({ length: n }, (_, i) => session(i));

describe("resolveProgramProgress", () => {
  it("тиждень змінюється після повного кола розкладу", () => {
    const at = (n: number) =>
      resolveProgramProgress(program, sessions(n), START);
    expect(at(0)).toMatchObject({ done: 0, week: 1, finished: false });
    expect(at(perWeek - 1)?.week).toBe(1);
    expect(at(perWeek)?.week).toBe(2);
  });

  it("після останнього тренування програму пройдено, номер не росте", () => {
    const total = perWeek * program.durationWeeks;
    expect(
      resolveProgramProgress(program, sessions(total - 1), START),
    ).toMatchObject({ week: program.durationWeeks, finished: false });
    expect(
      resolveProgramProgress(program, sessions(total + 2), START),
    ).toMatchObject({ week: program.durationWeeks, finished: true, total });
  });

  it("пауза, обірване, чуже й старіше за початок не рухають тиждень", () => {
    const list = [
      session(0, { from: "2027-01-01T08:00:00.000Z" }),
      session(0),
      session(1, { reps: 0 }),
      { ...session(2), programRef: { programId: "ppl", slot: 0 } },
      { ...session(3), programRef: null },
      { ...session(4), startedAt: null },
      session(40),
    ];
    expect(resolveProgramProgress(program, list, START)?.done).toBe(2);
  });

  it("без дати початку рахує від появи тижнів, а не всю історію", () => {
    const before = session(0, { from: "2026-11-02T08:00:00.000Z" });
    expect(Date.parse(before.startedAt)).toBeLessThan(
      Date.parse(PROGRAM_WEEKS_EPOCH),
    );
    expect(
      resolveProgramProgress(program, [before, session(1)], null)?.done,
    ).toBe(1);
  });
});

describe("легший тиждень", () => {
  it.each([
    [6, [5]],
    [8, [5]],
    [12, [5, 9]],
    [4, []],
    [5, []],
  ])("програма на %i тижнів", (durationWeeks, expected) => {
    const weeks = Array.from({ length: durationWeeks }, (_, i) => i + 1);
    expect(
      weeks.filter((w) => isLighterWeekOffered({ durationWeeks }, w)),
    ).toEqual(expected);
  });

  it("половина підходів угору", () => {
    expect([1, 2, 3, 4, 5].map(lighterWeekSets)).toEqual([1, 1, 2, 2, 3]);
  });
});

describe("проходження програми", () => {
  const run = { programId: program.id, startedAt: START, lighterWeeks: {} };

  it("читає рядок бази, зіпсоване дає null, зайві ключі тижнів відкидає", () => {
    expect(
      parseProgramRun(
        JSON.stringify({ ...run, lighterWeeks: { 5: true, x: true, 9: "ні" } }),
      ),
    ).toEqual({ ...run, lighterWeeks: { 5: true } });
    for (const bad of [
      null,
      "{",
      "5",
      { ...run, programId: "" },
      { ...run, startedAt: "колись" },
    ]) {
      expect(parseProgramRun(bad)).toBeNull();
    }
  });

  it("читає старе проходження без записаного вибору легших тижнів", () => {
    expect(parseProgramRun({ ...run, lighterWeeks: null })).toEqual(run);
  });

  it("проходження іншої програми не читається", () => {
    const state = resolveProgramWeek(program, sessions(4 * perWeek), {
      ...run,
      programId: "ppl",
      lighterWeeks: { 5: true },
    });
    expect(state).toMatchObject({
      week: 5,
      lighter: false,
      offerLighter: true,
    });
  });

  it("новий початок скидає курсор на розклад", () => {
    const at = new Date("2027-03-01T12:00:00Z"); // понеділок
    const done = [session(0)];
    expect(resolveProgramCursor(program, done, at)?.slot).toBe(1);
    expect(
      resolveProgramCursor(program, done, at, "2027-02-01T00:00:00.000Z")?.slot,
    ).toBe(0);
  });

  it.each([
    { answer: true, lighter: true },
    { answer: false, lighter: false },
  ])("зберігає вибір легшого тижня: $answer", ({ answer, lighter }) => {
    const stored = JSON.stringify({
      ...startProgramRun(program.id, new Date(START)),
      lighterWeeks: { 5: answer },
    });
    const restored = parseProgramRun(stored);
    expect(restored?.startedAt).toBe(START);
    expect(
      resolveProgramWeek(program, sessions(4 * perWeek), restored),
    ).toMatchObject({ week: 5, lighter, offerLighter: false });
  });

  it.each([{ schedule: [] }, { durationWeeks: 0 }])(
    "програма без повного розкладу чи тривалості не має поточного тижня",
    (override) => {
      expect(
        resolveProgramWeek({ ...program, ...override }, sessions(2), run),
      ).toBeNull();
    },
  );
});

describe("підсумок робочої ваги", () => {
  const summaryProgram: TrainingProgramDef = {
    ...program,
    schedule: [
      { day: 1, sessionKey: "base", name: "База" },
      { day: 3, sessionKey: "removed", name: "Вилучена сесія" },
    ],
    sessions: {
      base: {
        name: "База",
        exerciseIds: ["squat", "bench", "row", "pullup"],
        progressionKg: 2.5,
        defaultRestSec: 120,
      },
    },
  };

  function lift(
    exerciseId: string,
    nameUk: string,
    ...sets: WorkoutSet[]
  ): WorkoutItem {
    return {
      id: exerciseId,
      exerciseId,
      nameUk,
      primaryGroup: "",
      musclesPrimary: [],
      musclesSecondary: [],
      type: "strength",
      sets,
    };
  }

  const working = (weightKg: number): WorkoutSet => ({ weightKg, reps: 5 });

  function workout(index: number, items: WorkoutItem[]): Workout {
    const saved = session(index);
    return {
      ...saved,
      id: `workout-${index}`,
      groups: [],
      warmup: null,
      cooldown: null,
      note: "",
      items,
      programRef: { programId: summaryProgram.id, slot: 0 },
    };
  }

  it("бере найважчий робочий підхід першого й останнього тренування", () => {
    const first = workout(0, [
      lift("squat", "Присідання", working(55), working(60)),
      lift("bench", "Жим", working(35)),
      lift("row", "Тяга", working(40)),
    ]);
    const middle = workout(1, [
      lift("squat", "Присідання", working(110)),
      lift("bench", "Жим", working(55)),
      lift("row", "Тяга", working(50)),
    ]);
    const last = workout(2, [
      lift("squat", "Присідання", working(75), working(70), {
        ...working(125),
        setType: "warmup",
      }),
      lift("bench", "Жим лежачи", working(45), {
        ...working(90),
        done: false,
      }),
      lift("row", "Тяга", working(55)),
    ]);
    const outside = workout(-1, last.items);
    const invalidSlot = workout(3, middle.items);
    invalidSlot.programRef = { programId: summaryProgram.id, slot: 99 };

    expect(
      programWeightChanges(
        summaryProgram,
        [last, outside, invalidSlot, first, middle],
        START,
      ),
    ).toEqual([
      { exerciseId: "squat", name: "Присідання", fromKg: 60, toKg: 75 },
      { exerciseId: "bench", name: "Жим лежачи", fromKg: 35, toKg: 45 },
    ]);
  });

  it("пропускає вправи без двох вимірів робочої ваги", () => {
    const first = workout(0, [
      lift("squat", "Присідання", working(60), working(55), working(55)),
      lift("bench", "Жим", working(35)),
      lift("pullup", "Підтягування", working(0)),
    ]);
    const last = workout(1, [
      lift("squat", "Присідання", working(70), working(65), working(65)),
      { ...lift("row", "Тяга"), sets: undefined },
      lift("pullup", "Підтягування", working(0)),
    ]);
    expect(programWeightChanges(summaryProgram, [first, last], START)).toEqual([
      { exerciseId: "squat", name: "Присідання", fromKg: 60, toKg: 70 },
    ]);
  });
});
