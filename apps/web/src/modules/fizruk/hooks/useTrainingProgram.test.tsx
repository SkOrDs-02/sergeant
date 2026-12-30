// @vitest-environment jsdom
/**
 * `useTrainingProgram` після data-39: активна програма живе в SQLite
 * (`fizruk_programs`) і їде в sync через dual-write, а не в localStorage.
 *
 * Мокається лише межа dual-write (`triggerFizrukDualWrite`); diff рахується
 * справжнім `diffFizrukDualWriteOps`, як у sqlite-writer-а.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/sqliteWriter/index", () => ({
  triggerFizrukDualWrite: vi.fn(),
  isFizrukDualWriteRegistered: vi.fn(() => true),
}));

import { PROGRAM_WEEKS_EPOCH, type Workout } from "@sergeant/fizruk-domain";
import {
  isFizrukDualWriteRegistered,
  triggerFizrukDualWrite,
} from "../lib/sqliteWriter/index";
import { diffFizrukDualWriteOps } from "../lib/sqliteWriter/diff/index";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../lib/sqliteReader";
import {
  __resetFizrukSqliteReadGateForTests,
  notifyFizrukSqliteCacheRefresh,
} from "../lib/sqliteReadGate";
import { useTrainingProgram } from "./useTrainingProgram";

const LEGACY_LS_KEY = "fizruk_active_program_id_v1";

function allOps() {
  return vi
    .mocked(triggerFizrukDualWrite)
    .mock.calls.flatMap(([prev, next]) => diffFizrukDualWriteOps(prev, next));
}

describe("useTrainingProgram", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(triggerFizrukDualWrite).mockClear();
    __resetFizrukSqliteReadGateForTests();
    __setFizrukSqliteCacheForTests({ programs: null });
  });
  afterEach(() => {
    clearFizrukSqliteCache();
    __resetFizrukSqliteReadGateForTests();
  });

  it("exposes the built-in program list and no active program by default", () => {
    const { result } = renderHook(() => useTrainingProgram());
    expect(result.current.programs.length).toBeGreaterThan(0);
    expect(result.current.activeProgramId).toBeNull();
    expect(result.current.activeProgram).toBeNull();
  });

  it("activateProgram('ppl') emits a programs-set op for fizruk_programs, not an LS write", () => {
    const { result } = renderHook(() => useTrainingProgram());
    act(() => result.current.activateProgram("ppl"));

    expect(result.current.activeProgramId).toBe("ppl");
    expect(result.current.activeProgram?.id).toBe("ppl");
    expect(allOps()).toEqual([
      {
        kind: "programs-set",
        programs: {
          activeProgramId: "ppl",
          run: {
            programId: "ppl",
            startedAt: expect.any(String),
            lighterWeeks: {},
          },
        },
      },
    ]);
    expect(localStorage.getItem(LEGACY_LS_KEY)).toBeNull();
  });

  it("returns the active program from the SQLite cache after localStorage is wiped", () => {
    __setFizrukSqliteCacheForTests({ programs: { activeProgramId: "ppl" } });
    localStorage.clear();

    const { result } = renderHook(() => useTrainingProgram());

    expect(result.current.activeProgramId).toBe("ppl");
    expect(result.current.activeProgram?.id).toBe("ppl");
  });

  it("picks up an active program that arrives through a pull (cache refresh tick)", () => {
    const { result } = renderHook(() => useTrainingProgram());
    expect(result.current.activeProgramId).toBeNull();

    // Pull-оп `fizruk_programs` з іншого пристрою -> refreshCachesAfterPull
    // оновлює кеш і сповіщає гейт.
    __setFizrukSqliteCacheForTests({
      programs: { activeProgramId: "upper_lower" },
    });
    act(() => notifyFizrukSqliteCacheRefresh());

    expect(result.current.activeProgramId).toBe("upper_lower");
    expect(result.current.activeProgram?.id).toBe("upper_lower");
  });

  it("pull that clears the program on another device clears it here too", () => {
    __setFizrukSqliteCacheForTests({ programs: { activeProgramId: "ppl" } });
    const { result } = renderHook(() => useTrainingProgram());
    expect(result.current.activeProgramId).toBe("ppl");

    __setFizrukSqliteCacheForTests({ programs: { activeProgramId: null } });
    act(() => notifyFizrukSqliteCacheRefresh());

    expect(result.current.activeProgramId).toBeNull();
  });

  it("deactivates by emitting a programs-set op with a null id", () => {
    __setFizrukSqliteCacheForTests({ programs: { activeProgramId: "ppl" } });
    const { result } = renderHook(() => useTrainingProgram());
    act(() => result.current.deactivateProgram());

    expect(result.current.activeProgramId).toBeNull();
    expect(result.current.activeProgram).toBeNull();
    expect(allOps()).toEqual([
      { kind: "programs-set", programs: { activeProgramId: null } },
    ]);
  });

  it("activateProgram(null) clears an active program", () => {
    const { result } = renderHook(() => useTrainingProgram());
    act(() => result.current.activateProgram("ppl"));
    act(() => result.current.activateProgram(null));
    expect(result.current.activeProgramId).toBeNull();
  });

  it("an explicit choice evicts the legacy LS key so a cleared choice cannot resurrect", () => {
    localStorage.setItem(LEGACY_LS_KEY, "full_body");
    const { result } = renderHook(() => useTrainingProgram());
    act(() => result.current.deactivateProgram());
    expect(localStorage.getItem(LEGACY_LS_KEY)).toBeNull();
  });

  it("guest without a dual-write context keeps the choice in LS (the trigger is a no-op)", () => {
    vi.mocked(isFizrukDualWriteRegistered).mockReturnValue(false);
    try {
      const { result } = renderHook(() => useTrainingProgram());
      act(() => result.current.activateProgram("ppl"));
      expect(localStorage.getItem(LEGACY_LS_KEY)).toBe("ppl");
      act(() => result.current.deactivateProgram());
      expect(localStorage.getItem(LEGACY_LS_KEY)).toBeNull();
    } finally {
      vi.mocked(isFizrukDualWriteRegistered).mockReturnValue(true);
    }
  });

  it("pre-warm: a cold cache falls back to the legacy LS key until the boot drain runs", () => {
    clearFizrukSqliteCache();
    localStorage.setItem(LEGACY_LS_KEY, "full_body");
    const { result } = renderHook(() => useTrainingProgram());
    expect(result.current.activeProgramId).toBe("full_body");
  });

  it("a warm cache without a row wins over a stale LS key", () => {
    localStorage.setItem(LEGACY_LS_KEY, "full_body");
    const { result } = renderHook(() => useTrainingProgram());
    expect(result.current.activeProgramId).toBeNull();
  });

  it("сьогоднішня сесія — курсор журналу, а не день тижня (П-10)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Пт 2026-04-24: за днем тижня це слот 2, але останнє повноцінне
    // тренування програми закрило слот 0, тож сьогодні слот 1.
    vi.setSystemTime(new Date("2026-04-24T12:00:00"));
    try {
      const workouts = [
        {
          startedAt: "2026-04-20T10:00:00",
          endedAt: "2026-04-20T10:40:00",
          items: [
            {
              type: "strength",
              sets: [
                { weightKg: 60, reps: 5, done: true },
                { weightKg: 60, reps: 5, done: true },
                { weightKg: 60, reps: 5, done: true },
              ],
            },
          ],
          programRef: { programId: "starting_strength", slot: 0 },
        },
      ];
      __setFizrukSqliteCacheForTests({
        programs: { activeProgramId: "starting_strength" },
      });
      const { result } = renderHook(() =>
        useTrainingProgram(workouts as unknown as Workout[]),
      );
      expect(result.current.todaySession).toEqual({
        sessionKey: "ss_b",
        name: "Workout B",
        slot: 1,
      });
      expect(result.current.restSession).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("тижні програми", () => {
    const session = (i: number, kg = 60 + i): Workout =>
      ({
        id: `w${i}`,
        startedAt: new Date(
          Date.parse(PROGRAM_WEEKS_EPOCH) + (i + 1) * 86_400_000,
        ).toISOString(),
        endedAt: new Date(
          Date.parse(PROGRAM_WEEKS_EPOCH) + (i + 1) * 86_400_000 + 2_400_000,
        ).toISOString(),
        items: [
          {
            id: `i${i}`,
            exerciseId: "squat_barbell",
            nameUk: "Присідання зі штангою",
            type: "strength",
            sets: Array.from({ length: 3 }, () => ({
              weightKg: kg,
              reps: 5,
              done: true,
            })),
          },
        ],
        programRef: { programId: "starting_strength", slot: i % 3 },
      }) as unknown as Workout;
    const journal = (n: number) =>
      Array.from({ length: n }, (_, i) => session(i));
    const mount = (workouts: Workout[]) => {
      __setFizrukSqliteCacheForTests({
        programs: { activeProgramId: "starting_strength" },
      });
      return renderHook(() => useTrainingProgram(workouts));
    };

    it("пʼятий тиждень питає про легший, відповідь зберігається", () => {
      const { result } = mount(journal(12));
      expect(result.current.programWeek).toMatchObject({
        week: 5,
        offerLighter: true,
        lighter: false,
      });
      act(() => result.current.programWeek!.choose(true));
      expect(result.current.programWeek).toMatchObject({
        week: 5,
        offerLighter: false,
        lighter: true,
      });
      expect(allOps()).toEqual([
        {
          kind: "programs-set",
          programs: {
            activeProgramId: "starting_strength",
            run: {
              programId: "starting_strength",
              startedAt: PROGRAM_WEEKS_EPOCH,
              lighterWeeks: { "5": true },
            },
          },
        },
      ]);
    });

    it("відмова від легшого лишає звичайний тиждень", () => {
      const { result } = mount(journal(12));
      act(() => result.current.programWeek!.choose(false));
      expect(result.current.programWeek).toMatchObject({
        offerLighter: false,
        lighter: false,
      });
    });

    it("пройдена програма: підсумок ваги, без сесій; «ще раз» з першого тижня", () => {
      const { result } = mount(journal(60));
      const week = result.current.programWeek!;
      expect(week.finished).toBe(true);
      expect(week.changes[0]).toMatchObject({
        name: "Присідання зі штангою",
        fromKg: 60,
        toKg: 119,
      });
      expect(result.current.todaySession).toBeNull();
      expect(result.current.restSession).toBeNull();
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(
        new Date(Date.parse(PROGRAM_WEEKS_EPOCH) + 90 * 86_400_000),
      );
      try {
        act(() => week.restart());
      } finally {
        vi.useRealTimers();
      }
      expect(result.current.programWeek).toMatchObject({
        week: 1,
        done: 0,
        finished: false,
      });
    });
  });
});
