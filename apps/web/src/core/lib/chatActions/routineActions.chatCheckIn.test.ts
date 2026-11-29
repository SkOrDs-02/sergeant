// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  loadRoutineState,
  saveRoutineState,
} from "../../../modules/routine/lib/routineStorage";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "../../../modules/routine/lib/sqliteReader";
import { handleRoutineAction } from "./routineActions";

const trackEvent = vi.hoisted(() => vi.fn());
vi.mock("../../observability/analytics", async (importActual) => ({
  ...(await importActual<typeof import("../../observability/analytics")>()),
  trackEvent,
}));

function reset() {
  localStorage.clear();
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
}

beforeEach(() => {
  reset();
  trackEvent.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T12:00:00"));
  const state = loadRoutineState();
  saveRoutineState({
    ...state,
    habits: [
      {
        id: "h1",
        name: "Вода",
        emoji: "✓",
        archived: false,
        paused: false,
        recurrence: "daily",
        startDate: "2026-01-01",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        reminderTimes: [],
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    habitOrder: ["h1"],
  });
});
afterEach(() => {
  reset();
  vi.useRealTimers();
});

const checkedCalls = () =>
  trackEvent.mock.calls.filter(([name]) => name === "routine_habit_checked");

describe("чат-відмітка звички шле спільну подію чекіну", () => {
  it("mark_habit_done: одна подія з source=chat", () => {
    handleRoutineAction({ name: "mark_habit_done", input: { habit_id: "h1" } });
    const calls = checkedCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[1]).toMatchObject({
      source: "chat",
      state: "done",
      day_key: "2026-04-22",
    });
  });

  it("complete_habit_for_date completed:true: подія source=chat", () => {
    handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-21", completed: true },
    });
    expect(checkedCalls()).toHaveLength(1);
  });

  it("повторна відмітка (вже виконано) подію не дублює", () => {
    handleRoutineAction({ name: "mark_habit_done", input: { habit_id: "h1" } });
    handleRoutineAction({ name: "mark_habit_done", input: { habit_id: "h1" } });
    expect(checkedCalls()).toHaveLength(1);
  });
});

describe("чат: зняття відмітки і undo", () => {
  const undoneCalls = () =>
    checkedCalls().filter(
      ([, p]) => (p as { state?: string }).state === "undone",
    );

  it("complete_habit_for_date completed:false шле undone, на no-op не шле", () => {
    handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-21", completed: true },
    });
    trackEvent.mockClear();
    handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-21", completed: false },
    });
    expect(undoneCalls()).toHaveLength(1);
    trackEvent.mockClear();
    handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-21", completed: false },
    });
    expect(checkedCalls()).toHaveLength(0);
  });

  it("undo чат-відмітки шле undone, undo чат-зняття шле done", () => {
    const out = handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "h1" },
    });
    if (typeof out !== "object" || !out) throw new Error("no undo");
    trackEvent.mockClear();
    out.undo?.();
    expect(undoneCalls()).toHaveLength(1);

    const off = handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-21", completed: true },
    });
    const un = handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-21", completed: false },
    });
    void off;
    if (typeof un !== "object" || !un) throw new Error("no undo");
    trackEvent.mockClear();
    un.undo?.();
    expect(
      checkedCalls().map(([, p]) => (p as { state: string }).state),
    ).toEqual(["done"]);
  });

  it("undo повертає «не зміг» гнучкої звички з добраною ціллю", () => {
    // 2026-04-20 — понеділок; ціль 2, відмітки пн+вт, skip на ср (04-22).
    const st = loadRoutineState();
    saveRoutineState({
      ...st,
      habits: [
        {
          ...st.habits[0]!,
          recurrence: "flexible",
          weekdays: [],
          weeklyTargetHistory: [{ from: "2026-01-01", target: 2 }],
        },
      ],
      completions: { h1: ["2026-04-20", "2026-04-21"] },
      skips: {
        h1: {
          "2026-04-22": { reason: "sick", at: "2026-04-22T08:00:00.000Z" },
        },
      },
    });
    const out = handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "h1", date: "2026-04-22" },
    });
    if (typeof out !== "object" || !out) throw new Error("no undo");
    expect(loadRoutineState().skips?.["h1"]?.["2026-04-22"]).toBeUndefined();
    out.undo?.();
    expect(loadRoutineState().skips?.["h1"]?.["2026-04-22"]?.reason).toBe(
      "sick",
    );
    expect(loadRoutineState().completions["h1"]).not.toContain("2026-04-22");
  });
});
