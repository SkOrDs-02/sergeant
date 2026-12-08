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
import type { ChatAction, ChatActionResult } from "./types";

beforeEach(() => {
  localStorage.clear();
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T12:00:00"));
});
afterEach(() => {
  localStorage.clear();
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  vi.useRealTimers();
});

function run(action: ChatAction): { result: string; undo?: () => void } {
  const out: ChatActionResult | undefined = handleRoutineAction(action);
  if (out == null) throw new Error("handler returned undefined");
  return typeof out === "string" ? { result: out } : out;
}

function seedHabit(id: string, name: string, extra?: Record<string, unknown>) {
  const state = loadRoutineState();
  saveRoutineState({
    ...state,
    habits: [
      ...state.habits,
      {
        id,
        name,
        emoji: "✓",
        archived: false,
        paused: false,
        recurrence: "daily" as const,
        startDate: "2026-01-01",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        reminderTimes: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        ...extra,
      },
    ],
    habitOrder: [...state.habitOrder, id],
  });
}

describe("delete_habit", () => {
  it("видаляє звичку з історією, undo відновлює все", () => {
    seedHabit("h1", "Вода");
    run({
      name: "mark_habit_done",
      input: { habit_id: "h1", date: "2026-04-20" },
    });
    const out = run({ name: "delete_habit", input: { habit_id: "h1" } });
    expect(out.result).toContain("Вода");
    expect(out.result).toContain("відміток: 1");
    expect(loadRoutineState().habits.some((h) => h.id === "h1")).toBe(false);
    out.undo?.();
    const back = loadRoutineState();
    expect(back.habits.some((h) => h.id === "h1")).toBe(true);
    expect(back.completions["h1"]).toContain("2026-04-20");
  });

  it("error: невідомий id, порожній id", () => {
    expect(
      run({ name: "delete_habit", input: { habit_id: "nope" } }).result,
    ).toContain("не знайдено");
    expect(
      run({ name: "delete_habit", input: { habit_id: "" } }).result,
    ).toContain("habit_id");
  });
});

describe("skip_habit", () => {
  it("ставить «не зміг» на сьогодні, знімає відмітку, undo повертає її", () => {
    seedHabit("h1", "Зарядка");
    run({ name: "mark_habit_done", input: { habit_id: "h1" } });
    const out = run({
      name: "skip_habit",
      input: { habit_id: "h1", reason: "sick" },
    });
    expect(out.result).toContain("не зміг");
    expect(out.result).toContain("2026-04-22");
    let s = loadRoutineState();
    expect(s.skips?.["h1"]?.["2026-04-22"]?.reason).toBe("sick");
    expect(s.completions["h1"] ?? []).not.toContain("2026-04-22");
    out.undo?.();
    s = loadRoutineState();
    expect(s.skips?.["h1"]?.["2026-04-22"]).toBeUndefined();
    expect(s.completions["h1"]).toContain("2026-04-22");
  });

  it("clear=true знімає позначку; undo повертає", () => {
    seedHabit("h1", "Зарядка");
    run({ name: "skip_habit", input: { habit_id: "h1", date: "2026-04-21" } });
    const out = run({
      name: "skip_habit",
      input: { habit_id: "h1", date: "2026-04-21", clear: true },
    });
    expect(out.result).toContain("знято");
    expect(loadRoutineState().skips?.["h1"]?.["2026-04-21"]).toBeUndefined();
    out.undo?.();
    expect(loadRoutineState().skips?.["h1"]?.["2026-04-21"]?.reason).toBe(
      "other",
    );
  });

  it("error: майбутній день, поганий формат, нема що знімати", () => {
    seedHabit("h1", "Зарядка");
    expect(
      run({ name: "skip_habit", input: { habit_id: "h1", date: "2026-04-30" } })
        .result,
    ).toContain("майбутн");
    expect(
      run({ name: "skip_habit", input: { habit_id: "h1", date: "вчора" } })
        .result,
    ).toContain("YYYY-MM-DD");
    expect(
      run({ name: "skip_habit", input: { habit_id: "h1", clear: true } })
        .result,
    ).toContain("Немає позначки");
  });
});

describe("add_habit_note", () => {
  it("зберігає нотатку, undo повертає попередню", () => {
    seedHabit("h1", "Читання");
    run({ name: "add_habit_note", input: { habit_id: "h1", note: "Перша" } });
    const out = run({
      name: "add_habit_note",
      input: { habit_id: "h1", note: "Друга" },
    });
    const key = "h1__2026-04-22";
    expect(loadRoutineState().completionNotes?.[key]).toBe("Друга");
    out.undo?.();
    expect(loadRoutineState().completionNotes?.[key]).toBe("Перша");
  });

  it("error: порожній текст, невідома звичка, майбутня дата", () => {
    seedHabit("h1", "Читання");
    expect(
      run({ name: "add_habit_note", input: { habit_id: "h1", note: " " } })
        .result,
    ).toContain("текст");
    expect(
      run({ name: "add_habit_note", input: { habit_id: "zz", note: "x" } })
        .result,
    ).toContain("не знайдено");
    expect(
      run({
        name: "add_habit_note",
        input: { habit_id: "h1", note: "x", date: "2026-05-01" },
      }).result,
    ).toContain("майбутн");
  });
});

describe("remove_reminder", () => {
  it("прибирає нагадування, undo повертає", () => {
    seedHabit("h1", "Вода", { reminderTimes: ["09:00", "18:00"] });
    const out = run({
      name: "remove_reminder",
      input: { habit_id: "h1", time: "9:00" },
    });
    expect(out.result).toContain("09:00");
    const times = () =>
      loadRoutineState().habits.find((h) => h.id === "h1")?.reminderTimes;
    expect(times()).toEqual(["18:00"]);
    out.undo?.();
    expect([...(times() ?? [])].sort()).toEqual(["09:00", "18:00"]);
  });

  it("error: такого часу немає, поганий формат", () => {
    seedHabit("h1", "Вода", { reminderTimes: ["09:00"] });
    expect(
      run({ name: "remove_reminder", input: { habit_id: "h1", time: "10:00" } })
        .result,
    ).toContain("Немає нагадування");
    expect(
      run({ name: "remove_reminder", input: { habit_id: "h1", time: "bad" } })
        .result,
    ).toContain("HH:MM");
  });
});

describe("edit_habit · time_of_day / weekly_target", () => {
  it("time_of_day змінює час, поганий формат відхиляється", () => {
    seedHabit("h1", "Вода");
    const out = run({
      name: "edit_habit",
      input: { habit_id: "h1", time_of_day: "7:30" },
    });
    expect(out.result).toContain("07:30");
    expect(
      loadRoutineState().habits.find((h) => h.id === "h1")?.timeOfDay,
    ).toBe("07:30");
    expect(
      run({
        name: "edit_habit",
        input: { habit_id: "h1", time_of_day: "25:00" },
      }).result,
    ).toContain("HH:MM");
  });

  it("weekly_target робить звичку гнучкою «N на тиждень»", () => {
    seedHabit("h1", "Басейн");
    const out = run({
      name: "edit_habit",
      input: { habit_id: "h1", weekly_target: 3 },
    });
    expect(out.result).toContain("3 на тиждень");
    const h = loadRoutineState().habits.find((x) => x.id === "h1");
    expect(h?.recurrence).toBe("flexible");
    expect(h?.weeklyTargetHistory?.[0]?.target).toBe(3);
  });

  it("error: weekly_target поза 1-7 нічого не змінює", () => {
    seedHabit("h1", "Басейн");
    const out = run({
      name: "edit_habit",
      input: { habit_id: "h1", weekly_target: 9 },
    });
    expect(out.result).toContain("1-7");
    expect(
      loadRoutineState().habits.find((x) => x.id === "h1")?.recurrence,
    ).toBe("daily");
  });
});
