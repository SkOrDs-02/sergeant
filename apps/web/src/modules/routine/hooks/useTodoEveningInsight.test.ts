// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { RoutineState, Habit } from "../lib/types";
import { act } from "@testing-library/react";
import { streakAtRiskNotifyKey } from "@sergeant/routine-domain";
import { markStreakAtRiskShown } from "../lib/streakAtRiskShown";
import { useTodoEveningInsight } from "./useTodoEveningInsight";

/**
 * Cutover 2026-09-01 (LOG-3, ADR-0078): the "after 20:00" threshold reads
 * the device's own clock now, not Kyiv's — so the fixture pins wall-clock
 * time via `vi.setSystemTime` instead of mocking `getKyivDateParts`. Vitest
 * pins `TZ=UTC` (`apps/web/vitest.config.js`), so "device" here is UTC.
 */
const TODAY = "2026-07-19";

function setDeviceHour(hour: number): void {
  vi.setSystemTime(
    new Date(`${TODAY}T${String(hour).padStart(2, "0")}:00:00.000Z`),
  );
}

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: "h1",
    name: "Вода",
    recurrence: "daily",
    ...overrides,
  };
}

function makeState(
  habits: Habit[],
  completions: RoutineState["completions"] = {},
): RoutineState {
  return {
    schemaVersion: 1,
    prefs: {},
    tags: [],
    categories: [],
    habits,
    completions,
    habitOrder: habits.map((h) => h.id),
    completionNotes: {},
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useTodoEveningInsight", () => {
  it("returns null before 20:00 device-local even with pending habits", () => {
    setDeviceHour(19);
    const state = makeState([makeHabit({ id: "a" }), makeHabit({ id: "b" })]);
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current).toBeNull();
  });

  it("returns null in the evening when fewer than 2 habits are pending", () => {
    setDeviceHour(21);
    const state = makeState([makeHabit({ id: "a" })]);
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current).toBeNull();
  });

  it("returns an insight with the pending count when 2+ habits are pending in the evening", () => {
    setDeviceHour(21);
    const state = makeState([
      makeHabit({ id: "a" }),
      makeHabit({ id: "b" }),
      makeHabit({ id: "c" }),
    ]);
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current).toEqual({
      id: "routine-todo-evening",
      module: "routine",
      title: "3 звички чекають",
      subtitle: "Відмітити до кінця дня",
      askAiPrompt:
        "Вечір, а зі звичок сьогодні не відмічені: Вода, Вода, Вода. Допоможи вирішити, що з цього ще реально зробити, а що перенести.",
      action: { type: "navigate", path: "/routine?routineDay=2026-07-19" },
      showOn: "both",
    });
  });

  it("excludes archived habits from the pending count", () => {
    setDeviceHour(21);
    const state = makeState([
      makeHabit({ id: "a" }),
      makeHabit({ id: "b" }),
      makeHabit({ id: "c", archived: true }),
    ]);
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current?.title).toBe("2 звички чекають");
  });

  it("excludes habits already completed today", () => {
    setDeviceHour(21);
    const state = makeState(
      [makeHabit({ id: "a" }), makeHabit({ id: "b" }), makeHabit({ id: "c" })],
      { a: [TODAY] },
    );
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current?.title).toBe("2 звички чекають");
  });

  it("excludes habits not scheduled today (e.g. a one-off completed on a different date)", () => {
    setDeviceHour(21);
    const state = makeState([
      makeHabit({ id: "a", recurrence: "once", startDate: "2026-01-01" }),
      makeHabit({ id: "b" }),
      makeHabit({ id: "c" }),
    ]);
    const { result } = renderHook(() => useTodoEveningInsight(state));
    // "a" is a one-off scheduled for a past date, so only b+c count.
    expect(result.current?.title).toBe("2 звички чекають");
  });

  /**
   * PR-R4 follow-up (аудит 2026-09-13, coordinator доробка): без
   * `weekDoneCount` гнучка звичка вважалась запланованою завжди, тож
   * вечірня підказка рахувала її «незробленою», навіть коли тижневу ціль
   * уже добрано. TODAY = 2026-07-19 (нд), тиждень Пн 2026-07-13..Нд
   * 2026-07-19 — три відмітки пн/вт/ср добирають дефолтну ціль (3).
   */
  it("excludes a flexible habit whose weekly target is already met", () => {
    setDeviceHour(21);
    const state = makeState(
      [
        makeHabit({ id: "a", recurrence: "flexible" }),
        makeHabit({ id: "b" }),
        makeHabit({ id: "c" }),
      ],
      { a: ["2026-07-13", "2026-07-14", "2026-07-15"] },
    );
    const { result } = renderHook(() => useTodoEveningInsight(state));
    // "a" already met its weekly target → only b+c are pending.
    expect(result.current?.title).toBe("2 звички чекають");
  });

  /**
   * Guard проти надто агресивного фіксу вище: гнучка звичка, що ЩЕ не
   * добрала тижневу ціль, і далі рахується «незробленою» ввечері.
   */
  it("still counts a flexible habit as pending before the weekly target is met", () => {
    setDeviceHour(21);
    const state = makeState(
      [
        makeHabit({ id: "a", recurrence: "flexible" }),
        makeHabit({ id: "b" }),
        makeHabit({ id: "c" }),
      ],
      { a: ["2026-07-13"] }, // 1 з 3 цього тижня
    );
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current?.title).toBe("3 звички чекають");
  });

  // Українська плюралізація — три форми (one/few/many), не бінарна «N vs
  // N». 11 і 21 ловлять класичну помилку: 11 бере "many" ("звичок"), 21
  // повертається до "one" ("звичка"). N=1 тут недосяжний — хук повертає
  // `null`, коли `pendingNames.length < 2`.
  it.each([
    [2, "звички"],
    [5, "звичок"],
    [11, "звичок"],
    [21, "звичка"],
  ])("uses the correct plural form for N=%i (%s)", (n, form) => {
    setDeviceHour(21);
    const habits = Array.from({ length: n }, (_, i) =>
      makeHabit({ id: `h${i}` }),
    );
    const state = makeState(habits);
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current?.title).toBe(`${n} ${form} чекають`);
  });
});

describe("useTodoEveningInsight × серія під загрозою", () => {
  /** Серія 8 днів, вчора пропуск: сьогоднішній пропуск обірве серію. */
  function atRiskState(prefs: RoutineState["prefs"]): RoutineState {
    const done: string[] = [];
    for (let i = 2; i <= 9; i++) {
      const d = new Date(`${TODAY}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() - i);
      done.push(d.toISOString().slice(0, 10));
    }
    const state = makeState(
      [
        makeHabit({ id: "a", startDate: "2026-01-01" }),
        makeHabit({ id: "b", startDate: "2026-07-18" }),
      ],
      { a: done },
    );
    return { ...state, prefs };
  }

  function stubPermission(permission: NotificationPermission): void {
    vi.stubGlobal("Notification", { permission });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem(streakAtRiskNotifyKey(TODAY));
  });

  it("показує інсайт, коли браузер не дозволив сповіщення", () => {
    setDeviceHour(21);
    stubPermission("denied");
    const state = atRiskState({ routineRemindersEnabled: true });
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current?.id).toBe("routine-todo-evening");
  });

  it("показує інсайт, поки сповіщення про серію не показано (мітки дня немає)", () => {
    setDeviceHour(21);
    stubPermission("granted");
    const state = atRiskState({ routineRemindersEnabled: true });
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current?.id).toBe("routine-todo-evening");
  });

  it("мовчить, коли сповіщення про серію показано (мітка дня стоїть)", () => {
    setDeviceHour(21);
    stubPermission("granted");
    markStreakAtRiskShown(TODAY);
    const state = atRiskState({ routineRemindersEnabled: true });
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current).toBeNull();
  });

  it("перечитує мітку, коли вона з'являється (серверний push через воркер)", () => {
    setDeviceHour(21);
    stubPermission("granted");
    const state = atRiskState({ routineRemindersEnabled: true });
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current?.id).toBe("routine-todo-evening");
    act(() => markStreakAtRiskShown(TODAY));
    expect(result.current).toBeNull();
  });

  it("показує інсайт, коли сповіщення про серію вимкнено", () => {
    setDeviceHour(21);
    const state = atRiskState({
      routineRemindersEnabled: true,
      routineStreakAtRiskEnabled: false,
    });
    const { result } = renderHook(() => useTodoEveningInsight(state));
    expect(result.current?.id).toBe("routine-todo-evening");
  });
});
