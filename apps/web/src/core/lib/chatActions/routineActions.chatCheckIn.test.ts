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
