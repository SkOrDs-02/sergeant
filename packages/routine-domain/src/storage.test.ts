import { describe, expect, it } from "vitest";

import {
  ROUTINE_SCHEMA_VERSION,
  defaultRoutineState,
  ensureHabitOrder,
  normalizeCompletionList,
  normalizeCompletionsMap,
  normalizeHabit,
  normalizeReminderTimesStorage,
  normalizeRoutineState,
  parseRoutineState,
  routineUid,
  serializeRoutineState,
} from "./storage.js";
import type { Habit, RoutineState } from "./types.js";

function habit(partial: Partial<Habit>): Habit {
  return {
    id: "h1",
    name: "Habit",
    archived: false,
    recurrence: "daily",
    startDate: "2026-01-01",
    endDate: null,
    ...partial,
  };
}

function state(partial: Partial<RoutineState> = {}): RoutineState {
  return {
    ...defaultRoutineState(),
    ...partial,
  };
}

describe("routine-domain/storage", () => {
  it("відновлює лише можливий час нагадування зі старої копії", () => {
    const restored = normalizeRoutineState({
      habits: [habit({ reminderTimes: ["24:00", "08:60", "00:00", "23:59"] })],
    });
    expect(restored.habits[0]?.reminderTimes).toEqual(["00:00", "23:59"]);
  });

  it("залишає відмітки числового ключа й об'єднує перетини пауз з відкритим кінцем", () => {
    const restored = normalizeRoutineState({
      habits: [
        null,
        [],
        {
          id: 7,
          name: 42,
          pauseIntervals: [
            { from: "2026-01-04", to: "2026-01-07" },
            { from: "2026-01-02", to: "2026-01-05" },
            { from: "2026-01-07", to: null },
            { from: "2026-01-10", to: "2026-01-12" },
          ],
        },
      ],
      completions: { "7": ["2026-01-01"] },
    });
    expect(restored.habits).toEqual([
      expect.objectContaining({
        id: "7",
        name: "42",
        pauseIntervals: [{ from: "2026-01-02", to: null }],
      }),
    ]);
    expect(restored.completions["7"]).toEqual(["2026-01-01"]);
    expect(ensureHabitOrder(restored).state.habitOrder).toEqual(["7"]);
  });

  it("відновлює придатні записи зі змішаного бекапу", () => {
    const restored = normalizeRoutineState({
      tags: [null, "bad", { id: "keep", name: "Ранок" }],
      categories: [7, { id: "cat", name: "Рух" }],
      skips: {
        h1: {
          "2026-01-01": "bad",
          "2026-01-02": { reason: "travel" },
        },
      },
      habits: [
        habit({
          pauseIntervals: [
            { from: "2026-02-10", to: "2026-02-03" },
            { from: "2026-02-11", to: "bad" },
            { from: "2026-02-12", to: null },
          ],
          countTarget: 2,
          countUnit: "  ",
        }),
      ],
    });

    expect(restored.tags).toEqual([{ id: "keep", name: "Ранок" }]);
    expect(restored.categories).toEqual([{ id: "cat", name: "Рух" }]);
    expect(restored.skips).toEqual({
      h1: {
        "2026-01-02": { reason: "travel", at: "1970-01-01T00:00:00.000Z" },
      },
    });
    expect(restored.habits[0]).toMatchObject({
      pauseIntervals: [{ from: "2026-02-12", to: null }],
      countTarget: 2,
    });
    expect(restored.habits[0]).not.toHaveProperty("countUnit");
  });

  it("відновлює початок звички з коректної дати перед пошкодженим часом", () => {
    const restored = normalizeRoutineState({
      habits: [
        {
          id: "legacy",
          name: "Рух",
          createdAt: "2026-07-18Tbroken",
        },
      ],
    });
    expect(restored.habits[0]?.startDate).toBe("2026-07-18");
  });

  it("generates stable-shape ids with the requested prefix", () => {
    const first = routineUid("habit");
    const second = routineUid("habit");

    expect(first).toMatch(
      /^habit_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(second).not.toBe(first);
  });

  it("normalizes reminder times and completion maps", () => {
    expect(
      normalizeReminderTimesStorage(["08:00", "bad", 12, "20:30"]),
    ).toEqual(["08:00", "20:30"]);
    expect(normalizeReminderTimesStorage("08:00")).toEqual([]);
    expect(
      normalizeCompletionList([
        "2026-01-02",
        "nope",
        "2026-01-01",
        "2026-01-02",
      ]),
    ).toEqual(["2026-01-01", "2026-01-02"]);
    expect(normalizeCompletionList("2026-01-01")).toEqual([]);
    expect(
      normalizeCompletionsMap({
        h1: ["2026-01-02", "2026-01-01"],
        h2: "bad",
      }),
    ).toEqual({ h1: ["2026-01-01", "2026-01-02"], h2: [] });
    expect(normalizeCompletionsMap(null)).toEqual({});
    expect(normalizeCompletionsMap([])).toEqual({});
  });

  it("normalizes habit defaults from createdAt and invalid optional arrays", () => {
    expect(
      normalizeHabit({
        id: "h1",
        name: "Habit",
        createdAt: "2026-02-03T10:00:00.000Z",
        reminderTimes: ["08:00", "bad"],
        weekdays: [],
      }),
    ).toMatchObject({
      recurrence: "daily",
      startDate: "2026-02-03",
      endDate: null,
      timeOfDay: "",
      reminderTimes: ["08:00"],
      weekdays: [0, 1, 2, 3, 4, 5, 6],
    });

    expect(
      normalizeHabit({
        id: "h2",
        name: "Timed",
        startDate: "2026-01-05",
        endDate: "2026-01-10",
        timeOfDay: 930,
        weekdays: [0, 2],
      }),
    ).toMatchObject({
      startDate: "2026-01-05",
      endDate: "2026-01-10",
      timeOfDay: "930",
      weekdays: [0, 2],
    });
  });

  it("returns fresh default state objects", () => {
    const a = defaultRoutineState();
    const b = defaultRoutineState();

    a.habits.push(habit({ id: "mutated" }));

    expect(b.habits).toEqual([]);
    expect(b.schemaVersion).toBe(ROUTINE_SCHEMA_VERSION);
  });

  it("ensures habitOrder references active habits exactly once", () => {
    const input = state({
      habits: [
        habit({ id: "b" }),
        habit({ id: "a" }),
        habit({ id: "archived", archived: true }),
      ],
      habitOrder: ["missing", "a", "archived"],
    });

    const result = ensureHabitOrder(input);

    expect(result.changed).toBe(true);
    // Архівна тримає своє місце, але без місця сама не додається.
    expect(result.state.habitOrder).toEqual(["a", "archived", "b"]);

    const stable = ensureHabitOrder(
      state({ habits: [habit({ id: "a" })], habitOrder: ["a"] }),
    );
    expect(stable.changed).toBe(false);
    expect(stable.state.habitOrder).toEqual(["a"]);
  });

  it("normalizes routine state with defensive defaults", () => {
    const normalized = normalizeRoutineState({
      prefs: { routineRemindersEnabled: true },
      tags: "bad",
      categories: [{ id: "cat", name: "Category" }],
      habits: [
        {
          id: "h1",
          name: "Habit",
          createdAt: "2026-01-05T00:00:00.000Z",
          reminderTimes: ["08:00"],
        },
      ],
      completions: { h1: ["2026-01-06", "bad"] },
      habitOrder: "bad",
      completionNotes: { "h1__2026-01-06": "Good" },
    });

    expect(normalized.prefs).toMatchObject({
      showFizrukInCalendar: true,
      showFinykSubscriptionsInCalendar: true,
      routineRemindersEnabled: true,
    });
    expect(normalized.tags).toEqual([]);
    expect(normalized.categories).toEqual([{ id: "cat", name: "Category" }]);
    expect(normalized.habits[0]).toMatchObject({
      id: "h1",
      startDate: "2026-01-05",
      reminderTimes: ["08:00"],
    });
    expect(normalized.completions).toEqual({ h1: ["2026-01-06"] });
    expect(normalized.habitOrder).toEqual([]);
    expect(normalized.completionNotes).toEqual({ "h1__2026-01-06": "Good" });
  });

  it("parses and serializes routine state safely", () => {
    const parsed = parseRoutineState(
      JSON.stringify({
        prefs: { routineRemindersEnabled: true },
        habits: [{ id: "h1", name: "Habit", startDate: "2026-01-01" }],
      }),
    );

    expect(parsed.prefs.routineRemindersEnabled).toBe(true);
    expect(parsed.habits[0]?.startDate).toBe("2026-01-01");
    expect(parseRoutineState(null)).toEqual(defaultRoutineState());
    expect(parseRoutineState(undefined)).toEqual(defaultRoutineState());
    expect(parseRoutineState("{")).toEqual(defaultRoutineState());
    expect(parseRoutineState("[]")).toEqual(defaultRoutineState());
    expect(serializeRoutineState(parsed)).toBe(JSON.stringify(parsed));
  });
});
