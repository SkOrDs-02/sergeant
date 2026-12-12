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
import { handleQueryRoutineAction } from "./queryRoutineActions";
import type { ChatAction, ChatActionResult } from "./types";

beforeEach(() => {
  localStorage.clear();
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  vi.useFakeTimers();
  // Середа: weekly-звичка на пн/вт сьогодні не заплановано.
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

const doneToday = (id: string) =>
  (loadRoutineState().completions[id] ?? []).includes("2026-04-22");

describe("mark_all_habits_done", () => {
  it("відмічає заплановані й невиконані, решту не чіпає, undo знімає лише свої", () => {
    seedHabit("a", "Вода");
    seedHabit("b", "Читання");
    seedHabit("c", "Зарядка");
    seedHabit("d", "Лише пн", { recurrence: "weekly", weekdays: [0] });
    seedHabit("e", "Медитація");
    run({ name: "mark_habit_done", input: { habit_id: "a" } });
    run({ name: "skip_habit", input: { habit_id: "e", reason: "sick" } });
    const out = run({ name: "mark_all_habits_done", input: {} });
    expect(doneToday("a")).toBe(true);
    expect(doneToday("b")).toBe(true);
    expect(doneToday("c")).toBe(true);
    expect(doneToday("d")).toBe(false);
    expect(doneToday("e")).toBe(false);
    expect(out.result).toContain("Відмічено 2");
    expect(out.result).toContain("Читання");
    expect(out.result).toContain("уже були виконані: 1");
    expect(out.result).toContain("«не зміг» не чіпав: Медитація");
    out.undo?.();
    expect(doneToday("b")).toBe(false);
    expect(doneToday("c")).toBe(false);
    expect(doneToday("a")).toBe(true);
  });

  it("не чіпає гнучкі звички й лічильники та каже про це", () => {
    seedHabit("f", "Гнучка", { recurrence: "flexible" });
    seedHabit("g", "Склянки", { countTarget: 8, countUnit: "склянки" });
    const out = run({ name: "mark_all_habits_done", input: {} });
    expect(out.undo).toBeUndefined();
    expect(out.result).toContain("немає запланованих");
    expect(out.result).toContain("Гнучка");
    expect(doneToday("f")).toBe(false);
    expect(doneToday("g")).toBe(false);
  });

  it("без звичок чесно каже, що відмічати нічого", () => {
    expect(run({ name: "mark_all_habits_done", input: {} }).result).toContain(
      "немає запланованих",
    );
  });
});

describe("edit_habit: категорія й теги", () => {
  it("створює й призначає категорію та теги за назвами, query_habits їх показує", () => {
    seedHabit("h1", "Читання");
    const out = run({
      name: "edit_habit",
      input: { habit_id: "h1", category: "Розвиток", tags: ["вечір", "Книги"] },
    });
    expect(out.result).toContain('категорія → "Розвиток"');
    const st = loadRoutineState();
    const habit = st.habits.find((h) => h.id === "h1");
    expect(st.categories.map((c) => c.name)).toEqual(["Розвиток"]);
    expect(st.tags.map((t) => t.name)).toEqual(["вечір", "Книги"]);
    expect(habit?.categoryId).toBe(st.categories[0]?.id);
    expect(habit?.tagIds).toHaveLength(2);
    const q = handleQueryRoutineAction({
      name: "query_habits",
      input: { habit: "h1" },
    } as ChatAction);
    const text = typeof q === "string" ? q : q?.result;
    expect(text).toContain("Категорія: Розвиток; теги: вечір, Книги");
  });

  it("наявну категорію бере без урахування регістру, не дублює", () => {
    seedHabit("h1", "Читання");
    run({
      name: "edit_habit",
      input: { habit_id: "h1", category: "Розвиток" },
    });
    run({
      name: "edit_habit",
      input: { habit_id: "h1", category: "розвиток" },
    });
    expect(loadRoutineState().categories).toHaveLength(1);
  });

  it("порожній рядок і [] знімають; undo повертає попереднє", () => {
    seedHabit("h1", "Читання");
    run({
      name: "edit_habit",
      input: { habit_id: "h1", category: "Розвиток", tags: ["вечір"] },
    });
    const cleared = run({
      name: "edit_habit",
      input: { habit_id: "h1", category: "", tags: [] },
    });
    const habit = () => loadRoutineState().habits.find((h) => h.id === "h1");
    expect(cleared.result).toContain("категорію знято");
    expect(habit()?.categoryId ?? null).toBeNull();
    expect(habit()?.tagIds ?? []).toEqual([]);
    cleared.undo?.();
    expect(habit()?.categoryId).toBeTruthy();
    expect(habit()?.tagIds).toHaveLength(1);
  });

  it("некоректні типи відхиляються без змін", () => {
    seedHabit("h1", "Читання");
    const out = run({
      name: "edit_habit",
      input: { habit_id: "h1", tags: "вечір" as unknown as string[] },
    });
    expect(out.result).toContain("масивом");
    expect(loadRoutineState().tags).toHaveLength(0);
  });
});
