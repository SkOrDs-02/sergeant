import { describe, expect, it } from "vitest";

import { PROGRAM_CATALOGUE } from "./catalogue.js";
import { resolveProgramCursor } from "./cursor.js";
import {
  isLighterWeekOffered,
  lighterWeekSets,
  parseProgramRun,
  PROGRAM_WEEKS_EPOCH,
  resolveProgramProgress,
  resolveProgramWeek,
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
});
