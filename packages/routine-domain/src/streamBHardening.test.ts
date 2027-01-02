import { describe, expect, it } from "vitest";

import { applyAutoMarkHabit } from "./autoMark.js";
import { isValidDateKey } from "./dateKeys.js";
import { validateHabitDraft, habitToDraft } from "./drafts.js";
import {
  applyCreateHabit,
  applyDeleteHabit,
  applyMarkAllScheduledHabitsComplete,
  applyRestoreHabit,
  applySetHabitSkip,
  snapshotHabit,
} from "./reducers.js";
import {
  defaultRoutineState,
  normalizeCompletionList,
  normalizeRoutineState,
} from "./storage.js";
import type { RoutineState } from "./types.js";

function withHabit(opts: Record<string, unknown> = {}): {
  state: RoutineState;
  id: string;
} {
  const s = applyCreateHabit(defaultRoutineState(), {
    name: "Біг",
    startDate: "2026-01-01",
    id: "h1",
    ...opts,
  });
  return { state: s, id: "h1" };
}

describe("видалення / undo звички", () => {
  it("чистить skips і counts, а restore повертає їх", () => {
    const { state } = withHabit();
    const s: RoutineState = {
      ...state,
      completions: { h1: ["2026-02-02"] },
      skips: {
        h1: { "2026-02-03": { reason: "sick", at: "2026-02-03T00:00:00Z" } },
      },
      counts: { h1: { "2026-02-02": 3 } },
    };
    const snap = snapshotHabit(s, "h1");
    const del = applyDeleteHabit(s, "h1");
    expect(del.skips?.["h1"]).toBeUndefined();
    expect(del.counts?.["h1"]).toBeUndefined();
    const back = applyRestoreHabit(del, snap);
    expect(back.skips?.["h1"]?.["2026-02-03"]?.reason).toBe("sick");
    expect(back.counts?.["h1"]?.["2026-02-02"]).toBe(3);
    // вхід не мутовано
    expect(s.skips?.["h1"]).toBeDefined();
  });

  it("повертає підказку після видалення і зберігає історію іншої звички", () => {
    const { state, id } = withHabit();
    const other = applyCreateHabit(state, { name: "Вода", id: "water" });
    const before: RoutineState = {
      ...other,
      prefs: {
        ...other.prefs,
        "habitCue:h1": "Після сніданку",
        "habitCue:water": "Після прогулянки",
      },
      skips: {
        water: { "2026-02-03": { reason: "sick", at: "2026-02-03T00:00:00Z" } },
      },
      counts: { water: { "2026-02-02": 2 } },
    };

    const snapshot = snapshotHabit(before, id);
    const deleted = applyDeleteHabit(before, id);
    expect(deleted.prefs["habitCue:h1"]).toBeUndefined();
    expect(deleted.prefs["habitCue:water"]).toBe("Після прогулянки");

    const restored = applyRestoreHabit(deleted, snapshot);
    expect(restored.prefs).toEqual(before.prefs);
    expect(restored.habitOrder).toEqual(before.habitOrder);
    expect(restored.skips).toEqual(before.skips);
    expect(restored.counts).toEqual(before.counts);
  });

  it("відновлює причину пропуску й лічильник поверх старого стану без цих мап", () => {
    const { state, id } = withHabit({ countTarget: 3 });
    const skippedDay = "2026-02-03";
    const completedDay = "2026-02-02";
    const skip = { reason: "sick", at: "2026-02-03T00:00:00Z" } as const;
    const snapshot = snapshotHabit(
      {
        ...state,
        completions: { [id]: [completedDay] },
        skips: { [id]: { [skippedDay]: skip } },
        counts: { [id]: { [completedDay]: 3 } },
      },
      id,
    );
    const deleted = applyDeleteHabit(state, id);
    const legacyState: RoutineState = { ...deleted };
    delete legacyState.skips;

    const restored = applyRestoreHabit(legacyState, snapshot);
    expect(restored.completions).toEqual({ [id]: [completedDay] });
    expect(restored.skips).toEqual({ [id]: { [skippedDay]: skip } });
    expect(restored.counts).toEqual({ [id]: { [completedDay]: 3 } });
    expect(legacyState.skips).toBeUndefined();
    expect(legacyState.counts).toBeUndefined();
  });
});

describe("applySetHabitSkip", () => {
  it("майбутній день заборонений, якщо передано todayKey", () => {
    const { state } = withHabit();
    const same = applySetHabitSkip(
      state,
      "h1",
      "2026-06-10",
      "sick",
      undefined,
      {
        todayKey: "2026-06-01",
      },
    );
    expect(same).toBe(state);
    const ok = applySetHabitSkip(state, "h1", "2026-06-01", "sick", undefined, {
      todayKey: "2026-06-01",
    });
    expect(ok.skips?.["h1"]?.["2026-06-01"]).toBeDefined();
  });

  it("гнучка звичка з добраною ціллю не приймає пропуск на зайвий день", () => {
    const { state } = withHabit({
      recurrence: "flexible",
      weeklyTargetHistory: [{ from: "2026-01-01", target: 1 }],
    });
    // 2026-06-01 — понеділок; ціль 1 добрана в понеділок.
    const s = { ...state, completions: { h1: ["2026-06-01"] } };
    expect(applySetHabitSkip(s, "h1", "2026-06-03", "sick")).toBe(s);
  });
});

describe("масова відмітка і «не зміг»", () => {
  it("не знімає заявлений «не зміг»", () => {
    const { state } = withHabit();
    const s = applySetHabitSkip(state, "h1", "2026-06-01", "sick");
    const out = applyMarkAllScheduledHabitsComplete(s, "2026-06-01", {
      todayKey: "2026-06-01",
    });
    expect(out.skips?.["h1"]?.["2026-06-01"]).toBeDefined();
    expect(out.completions["h1"] ?? []).not.toContain("2026-06-01");
  });
});

describe("автовідмітка гнучкої звички", () => {
  it("не ставить зайву відмітку при добраній цілі", () => {
    const { state } = withHabit({
      recurrence: "flexible",
      weeklyTargetHistory: [{ from: "2026-01-01", target: 1 }],
    });
    const s = { ...state, completions: { h1: ["2026-06-01"] } };
    const out = applyAutoMarkHabit(s, "h1", "2026-06-03", {
      todayKey: "2026-06-03",
      suppressedToday: false,
    });
    expect(out).toBe(s);
  });
});

describe("нормалізація сховища", () => {
  it("відкидає неіснуючі дати", () => {
    expect(
      normalizeCompletionList(["2026-13-45", "2026-02-31", "2026-02-28"]),
    ).toEqual(["2026-02-28"]);
    expect(isValidDateKey("2026-02-31")).toBe(false);
  });

  it("витримує сміття в habits", () => {
    const s = normalizeRoutineState({
      habits: [
        null,
        5,
        { id: "a", name: { x: 1 } },
        {
          id: "b",
          name: "ок",
          startDate: "2026-03-05T10:00:00Z",
          endDate: "сміття",
          weekdays: ["1", 2, 9, -1, 1.5, "x"],
          createdAt: "2026-03-01T10:00:00Z",
        },
        {
          id: "c",
          name: 42,
          startDate: "bad",
          createdAt: "2026-03-01T12:00:00Z",
        },
      ],
    });
    // Звичка без читабельного імені лишається (її відмітки не стають сиротами).
    expect(s.habits.map((h) => h.id)).toEqual(["a", "b", "c"]);
    expect(s.habits[0]!.name).toBe("");
    const b = s.habits[1]!;
    expect(b.startDate).toBe("2026-03-05");
    expect(b.endDate).toBeNull();
    expect(b.weekdays).toEqual([1, 2]);
    const c = s.habits[2]!;
    expect(c.name).toBe("42");
    expect(c.startDate).toBe("2026-03-01");
  });
});

describe("нормалізація: id, createdAt, weekdays", () => {
  it("числовий id приводиться до рядка, запис без id відкидається", () => {
    const s = normalizeRoutineState({
      habits: [{ id: 7, name: "x" }, { name: "без id" }, null, "рядок"],
    });
    expect(s.habits.map((h) => h.id)).toEqual(["7"]);
  });

  it("createdAt без часу береться як є, без зсуву поясом", () => {
    const s = normalizeRoutineState({
      habits: [{ id: "a", name: "x", createdAt: "2026-07-20" }],
    });
    expect(s.habits[0]!.startDate).toBe("2026-07-20");
  });
});

describe("validateHabitDraft", () => {
  it("ловить endDate < startDate і NaN-ціль", () => {
    const { state } = withHabit({ recurrence: "flexible" });
    const base = habitToDraft(state.habits[0]!);
    const e1 = validateHabitDraft({
      ...base,
      startDate: "2026-05-10",
      endDate: "2026-05-01",
    });
    expect(e1.endDate).toBeTruthy();
    const e2 = validateHabitDraft({ ...base, weeklyTarget: Number.NaN });
    expect(e2.weeklyTarget).toBeTruthy();
  });
});
