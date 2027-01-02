import { describe, expect, it, vi } from "vitest";

import { dateKeyFromDate } from "./dateKeys.js";
import { isRoutineGlyph, upgradeHabitGlyph } from "./glyphs.js";
import {
  ROUTINE_SCHEMA_VERSION,
  defaultRoutineState,
  ensureHabitOrder,
  normalizeCompletionList,
  normalizeCompletionsMap,
  normalizeHabit,
  normalizePauseIntervals,
  normalizeReminderTimesStorage,
  normalizeRoutineState,
  normalizeSkipMap,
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
      normalizeReminderTimesStorage([
        "00:00",
        "bad",
        12,
        "24:00",
        "09:60",
        "23:59",
      ]),
    ).toEqual(["00:00", "23:59"]);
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

  it("зберігає дату початку з legacy-мітки з пошкодженим часом", () => {
    expect(
      normalizeHabit({
        id: "legacy",
        name: "Ходьба",
        createdAt: "2026-02-03T??",
      }),
    ).toMatchObject({ startDate: "2026-02-03" });
  });

  it("не створює дату початку з неіснуючого дня у старій копії", () => {
    vi.useFakeTimers();
    const now = new Date(2026, 5, 15, 12);
    vi.setSystemTime(now);
    try {
      const restored = parseRoutineState(
        JSON.stringify({
          habits: [
            { id: "bad-date", createdAt: "2026-02-29" },
            { id: "bad-iso", createdAt: "2026-02-29T10:00:00.000Z" },
            { id: "old-valid", createdAt: "2024-02-29" },
            { id: "old-offset", createdAt: "2024-02-29T22:00:00-08:00" },
          ],
        }),
      );
      expect(restored.habits.map(({ startDate }) => startDate)).toEqual([
        dateKeyFromDate(now),
        dateKeyFromDate(now),
        "2024-02-29",
        dateKeyFromDate(new Date("2024-03-01T06:00:00.000Z")),
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("відкидає перевернуті паузи й записи пропусків без даних", () => {
    const pause = { from: "2026-02-04", to: "2026-02-05" };
    expect(
      normalizePauseIntervals([
        { from: "2026-02-08", to: "2026-02-01" },
        pause,
      ]),
    ).toEqual([pause]);
    const skip = { reason: "sick", at: "2026-02-03T14:00:00Z" };
    expect(
      normalizeSkipMap({ "2026-02-02": null, "2026-02-03": skip }),
    ).toEqual({ "2026-02-03": skip });
  });

  it("мігрує складене emoji в канонічний гліф звички", () => {
    expect(isRoutineGlyph("run")).toBe(true);
    expect(isRoutineGlyph("🏃‍♂️")).toBe(false);
    expect(isRoutineGlyph(null)).toBe(false);
    expect(upgradeHabitGlyph("🏃‍♂️")).toBe("run");
    expect(normalizeHabit(habit({ emoji: "🏃‍♂️" })).emoji).toBe("run");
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
    expect(result.state.habitOrder).toEqual(["a", "b"]);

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

  it("відкидає записи тегів і категорій без id, зберігаючи числові legacy-id", () => {
    const restored = normalizeRoutineState({
      tags: [
        [],
        {},
        { id: "", name: "Порожній" },
        { id: 6, name: "Ранок", scope: "personal" },
      ],
      categories: [[], { name: "Без ідентифікатора" }, { id: 7, name: "Дім" }],
      habits: [{ id: "habit", tagIds: ["6"], categoryId: "7" }],
    });

    expect(restored.tags).toEqual([
      { id: "6", name: "Ранок", scope: "personal" },
    ]);
    expect(restored.categories).toEqual([{ id: "7", name: "Дім" }]);
    expect(restored.habits[0]).toMatchObject({
      tagIds: ["6"],
      categoryId: "7",
    });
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

  it("відновлює лише текстові нотатки зі старого стану", () => {
    expect(
      normalizeRoutineState({
        completionNotes: {
          "h1__2026-01-06": "Зроблено",
          "h1__2026-01-07": { invalid: true },
          "h1__2026-01-08": "",
          "h1__2026-01-09": 7,
        },
      }).completionNotes,
    ).toEqual({
      "h1__2026-01-06": "Зроблено",
      "h1__2026-01-08": "",
    });
    expect(
      normalizeRoutineState({ completionNotes: ["не мапа"] }).completionNotes,
    ).toEqual({});
  });
});
