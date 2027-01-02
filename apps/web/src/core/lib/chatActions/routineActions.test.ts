// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  habitScheduledOnDate,
  flexibleStreakBreakdown,
} from "@sergeant/routine-domain";
import {
  loadRoutineState,
  saveRoutineState,
} from "../../../modules/routine/lib/routineStorage";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "../../../modules/routine/lib/sqliteReader";
import { handleRoutineAction } from "./routineActions";
import type { ChatAction } from "./types";

beforeEach(() => {
  // Stage 8 PR #057r-tombstone — routine state is backed by the
  // SQLite warm cache, not localStorage. Reset both so each spec
  // starts from a known-clean state.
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

function call(action: ChatAction): string {
  const out = handleRoutineAction(action);
  if (out == null) {
    throw new Error(`handler returned ${typeof out}, expected string|object`);
  }
  return typeof out === "string" ? out : out.result;
}

function seedHabit(id: string, name: string, extra?: Record<string, unknown>) {
  const state = loadRoutineState();
  // Synthesise a habit with the legacy shape; routine-domain reducers
  // round-trip through `normalizeHabit` so missing optional fields
  // (createdAt, weekdays, recurrence, startDate, etc.) are filled
  // with defaults during the next normalize pass. The seed only needs
  // to be "good enough" for the chat-action handler to find the id.
  const newHabit = {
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
  };
  saveRoutineState({
    ...state,
    habits: [...state.habits, newHabit],
    habitOrder: [...state.habitOrder, id],
  });
}

// ---------------------------------------------------------------------------
// mark_habit_done
// ---------------------------------------------------------------------------
describe("mark_habit_done", () => {
  it("happy: marks habit done for today", () => {
    seedHabit("h1", "Вода");
    const out = call({
      name: "mark_habit_done",
      input: { habit_id: "h1" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Вода");
    expect(out).toContain("виконану");
    expect(out).toContain("2026-04-22");
  });

  it("happy: marks habit done for specific date", () => {
    seedHabit("h2", "Читання");
    const out = call({
      name: "mark_habit_done",
      input: { habit_id: "h2", date: "2026-04-20" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("2026-04-20");
  });

  it("shape: result is a non-empty string", () => {
    seedHabit("h3", "Медитація");
    const out = call({ name: "mark_habit_done", input: { habit_id: "h3" } });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });

  it("D-005: strips `id:` prefix the model echoes — completion lands under canonical key", () => {
    seedHabit("hab-xyz", "Вода");
    const out = call({
      name: "mark_habit_done",
      input: { habit_id: "id:hab-xyz" },
    });
    expect(out).toContain("Вода");
    expect(out).toContain("виконану");
    // Completion must land under the canonical id, not a phantom "id:hab-xyz" key.
    const state = loadRoutineState();
    expect(state.completions["hab-xyz"]).toContain("2026-04-22");
    expect(state.completions["id:hab-xyz"]).toBeUndefined();
  });

  it("D-005: unknown habit id returns error and writes no phantom completion", () => {
    const before = loadRoutineState();
    const out = handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "hab-does-not-exist" },
    });
    const result = typeof out === "string" ? out : out?.result;
    expect(result).toContain("Не знайшов");
    expect(loadRoutineState().completions).toEqual(before.completions);
  });
});

// ---------------------------------------------------------------------------
// create_habit
// ---------------------------------------------------------------------------
describe("create_habit", () => {
  it("happy: creates daily habit", () => {
    const out = call({
      name: "create_habit",
      input: { name: "Зарядка", emoji: "🏃" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Зарядка");
    expect(out).toContain("щодня");
  });

  it("error: empty name returns error", () => {
    const out = call({
      name: "create_habit",
      input: { name: "" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("без назви");
  });

  it("shape: result contains habit id", () => {
    const out = call({
      name: "create_habit",
      input: { name: "Тест" },
    });
    expect(typeof out).toBe("string");
    expect(out).toMatch(/id:/);
  });

  // Знахідка PR-R9: домен має ШІСТЬ розкладів, цей тул уміє пʼять. Доти
  // шостий (`flexible`, «N разів на тиждень») мовчки падав у `daily`, і
  // відповідь рапортувала успіх — людина просила три рази на тиждень і
  // отримувала щоденну звичку без жодного слова про це.
  it("PR-R9: says out loud when the asked-for recurrence was not applied", () => {
    const out = call({
      name: "create_habit",
      input: { name: "Басейн", recurrence: "flexible" },
    });
    expect(typeof out).toBe("string");
    // Фолбек лишається (звичка таки створюється), але вже НЕ мовчазний.
    expect(out).toContain("щодня");
    expect(out).toContain("«flexible»");
    expect(out).toContain("weekly_target");
  });

  it("PR-R9: stays silent when the recurrence was applied", () => {
    const out = call({
      name: "create_habit",
      input: { name: "Читання", recurrence: "weekdays" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("по буднях");
    expect(out).not.toContain("не ставлю");
  });

  // `once` у цьому тулі ПРИЙМАЄТЬСЯ (на відміну від `edit_habit`) — пін
  // тримає цю асиметрію видимою, бо опис тулзи доти казав інше.
  it("PR-R9: accepts 'once' on create", () => {
    const out = call({
      name: "create_habit",
      input: { name: "Візит", recurrence: "once" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("разово");
    expect(out).not.toContain("не ставлю");
  });

  // audit routine E-5: weekdays — Mon-first 0..6 (ISO 8601). Executor —
  // чистий passthrough; anchor задає опис тулзи в
  // `apps/server/src/modules/chat/toolDefs/routine.ts`. Межовий день
  // (понеділок/неділя) ловить off-by-one у будь-який бік.
  it("E-5: weekdays [0] means Monday, not Sunday", () => {
    call({
      name: "create_habit",
      input: { name: "Біг", recurrence: "weekly", weekdays: [0] },
    });

    const habit = loadRoutineState().habits.find((h) => h.name === "Біг");
    expect(habit).toBeDefined();
    expect(habitScheduledOnDate(habit!, "2026-04-27")).toBe(true); // понеділок
    expect(habitScheduledOnDate(habit!, "2026-05-03")).toBe(false); // неділя
  });
});

// ---------------------------------------------------------------------------
// create_reminder
// ---------------------------------------------------------------------------
describe("create_reminder", () => {
  it("happy: adds reminder to habit", () => {
    seedHabit("h1", "Вода");
    const out = call({
      name: "create_reminder",
      input: { habit_id: "h1", time: "09:00" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("09:00");
    expect(out).toContain("Вода");
  });

  it("error: invalid time format returns error", () => {
    seedHabit("h1", "Вода");
    const out = call({
      name: "create_reminder",
      input: { habit_id: "h1", time: "bad" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("HH:MM");
  });

  it.each(["24:00", "25:99", "7:60"])(
    "error: неможливий час %s не записується",
    (time) => {
      seedHabit("h1", "Вода");
      const out = call({
        name: "create_reminder",
        input: { habit_id: "h1", time },
      });
      expect(out).toContain("від 00:00 до 23:59");
    },
  );

  it("error: missing habit_id returns error", () => {
    const out = call({
      name: "create_reminder",
      input: { habit_id: "", time: "09:00" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("habit_id");
  });

  it("error: habit not found returns error", () => {
    const out = call({
      name: "create_reminder",
      input: { habit_id: "nonexistent", time: "09:00" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("не знайдено");
  });

  it("shape: result is a non-empty string", () => {
    seedHabit("h2", "Сон");
    const out = call({
      name: "create_reminder",
      input: { habit_id: "h2", time: "22:00" },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// complete_habit_for_date
// ---------------------------------------------------------------------------
describe("complete_habit_for_date", () => {
  it("happy: marks habit done for specific date", () => {
    seedHabit("h1", "Вода");
    const out = call({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-21" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("відмічено");
  });

  it("happy: uncompletes habit (completed=false)", () => {
    seedHabit("h1", "Вода");
    call({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-21" },
    });
    const out = call({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-21", completed: false },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("знято");
  });

  it("error: invalid date returns error", () => {
    seedHabit("h1", "Вода");
    const out = call({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "bad-date" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("YYYY-MM-DD");
  });

  it("error: habit not found returns error", () => {
    const out = call({
      name: "complete_habit_for_date",
      input: { habit_id: "missing", date: "2026-04-22" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("не знайдено");
  });

  it("shape: result is a non-empty string", () => {
    seedHabit("h1", "Тест");
    const out = call({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-22" },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// archive_habit (RISKY_TOOL)
// ---------------------------------------------------------------------------
describe("archive_habit", () => {
  it("happy: archives habit", () => {
    seedHabit("h1", "Зарядка");
    const out = call({
      name: "archive_habit",
      input: { habit_id: "h1" },
    });
    expect(out).toContain("заархівовано");
  });

  it("happy: unarchives habit", () => {
    seedHabit("h1", "Зарядка", { archived: true });
    const out = call({
      name: "archive_habit",
      input: { habit_id: "h1", archived: false },
    });
    expect(out).toContain("повернуто");
  });

  it("error: missing habit_id returns error", () => {
    const out = call({
      name: "archive_habit",
      input: { habit_id: "" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("habit_id");
  });

  it("error: habit not found returns error", () => {
    const out = call({
      name: "archive_habit",
      input: { habit_id: "missing" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("не знайдено");
  });

  it("shape: already archived returns idempotent message", () => {
    seedHabit("h1", "Зарядка", { archived: true });
    const out = call({
      name: "archive_habit",
      input: { habit_id: "h1", archived: true },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("вже");
  });
});

// ---------------------------------------------------------------------------
// add_calendar_event
// ---------------------------------------------------------------------------
describe("add_calendar_event", () => {
  it("undo видаляє створену подію", () => {
    const out = handleRoutineAction({
      name: "add_calendar_event",
      input: { name: "Зустріч", date: "2026-05-01" },
    });
    if (typeof out !== "object" || out == null) throw new Error("no undo");
    expect(loadRoutineState().habits).toHaveLength(1);
    out.undo?.();
    expect(loadRoutineState().habits).toHaveLength(0);
  });

  it("happy: adds calendar event", () => {
    const out = call({
      name: "add_calendar_event",
      input: { name: "Зустріч", date: "2026-05-01", time: "14:00" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Зустріч");
    expect(out).toContain("2026-05-01");
  });

  it("error: empty name returns error", () => {
    const out = call({
      name: "add_calendar_event",
      input: { name: "", date: "2026-05-01" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("назва");
  });

  it.each(["bad", "2026-02-30"])(
    "error: invalid date %s returns error",
    (date) => {
      const out = call({
        name: "add_calendar_event",
        input: { name: "X", date },
      });
      expect(typeof out).toBe("string");
      expect(out).toContain("YYYY-MM-DD");
    },
  );

  it("shape: result contains event id", () => {
    const out = call({
      name: "add_calendar_event",
      input: { name: "Тест", date: "2026-05-10" },
    });
    expect(typeof out).toBe("string");
    expect(out).toMatch(/id:/);
  });
});

// ---------------------------------------------------------------------------
// edit_habit
// ---------------------------------------------------------------------------
describe("edit_habit", () => {
  it("happy: edits habit name", () => {
    seedHabit("h1", "Старе");
    const out = call({
      name: "edit_habit",
      input: { habit_id: "h1", name: "Нове" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Нове");
    expect(out).toContain("оновлено");
  });

  it("error: missing habit_id returns error", () => {
    const out = call({
      name: "edit_habit",
      input: { habit_id: "" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("habit_id");
  });

  it("error: no changes returns error", () => {
    seedHabit("h1", "Тест");
    const out = call({
      name: "edit_habit",
      input: { habit_id: "h1" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Немає");
  });

  // Знахідка PR-R9, друга половина. Тут фолбеку не було взагалі: прохання
  // просто зникало. Перевіряються ОБИДВА шляхи — коли розклад був єдиною
  // зміною (інакше відповідь «Немає змін» не пояснювала причини) і коли
  // поруч ішла інша зміна (тоді успіх рапортувався, а прохання гинуло).
  it("PR-R9: explains an unsupported recurrence when it was the only ask", () => {
    seedHabit("h1", "Басейн");
    const out = call({
      name: "edit_habit",
      input: { habit_id: "h1", recurrence: "flexible" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Немає змін");
    expect(out).toContain("«flexible»");
  });

  it("PR-R9: explains an unsupported recurrence alongside a change that did apply", () => {
    seedHabit("h1", "Старе");
    const out = call({
      name: "edit_habit",
      input: { habit_id: "h1", name: "Нове", recurrence: "flexible" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("оновлено");
    expect(out).toContain("назва");
    expect(out).toContain("«flexible»");
  });

  it("shape: result is a non-empty string", () => {
    seedHabit("h1", "A");
    const out = call({
      name: "edit_habit",
      input: { habit_id: "h1", emoji: "🔥" },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });

  // Дзеркало E-5-кейсу з create_habit: weekdays [6] = неділя, не субота.
  it("E-5: weekdays [6] means Sunday, not Saturday", () => {
    seedHabit("h1", "Розтяжка");
    call({
      name: "edit_habit",
      input: { habit_id: "h1", recurrence: "weekly", weekdays: [6] },
    });

    const habit = loadRoutineState().habits.find((h) => h.id === "h1");
    expect(habit).toBeDefined();
    expect(habitScheduledOnDate(habit!, "2026-05-03")).toBe(true); // неділя
    expect(habitScheduledOnDate(habit!, "2026-05-02")).toBe(false); // субота
    expect(habitScheduledOnDate(habit!, "2026-04-27")).toBe(false); // понеділок
  });
});

// ---------------------------------------------------------------------------
// set_habit_schedule
// ---------------------------------------------------------------------------
describe("set_habit_schedule", () => {
  it("happy: sets weekly schedule", () => {
    seedHabit("h1", "Біг");
    const out = call({
      name: "set_habit_schedule",
      input: { habit_id: "h1", days: ["mon", "wed", "fri"] },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Пн");
    expect(out).toContain("Ср");
    expect(out).toContain("Пт");
  });

  it("error: empty days returns error", () => {
    seedHabit("h1", "X");
    const out = call({
      name: "set_habit_schedule",
      input: { habit_id: "h1", days: [] },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("непорожній");
  });

  it("error: unrecognized day names returns error", () => {
    seedHabit("h1", "X");
    const out = call({
      name: "set_habit_schedule",
      input: { habit_id: "h1", days: ["funday"] },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("розпізнати");
  });

  it("shape: result is a non-empty string", () => {
    seedHabit("h1", "X");
    const out = call({
      name: "set_habit_schedule",
      input: { habit_id: "h1", days: ["пн"] },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// pause_habit
// ---------------------------------------------------------------------------
describe("pause_habit", () => {
  it("happy: pauses habit", () => {
    seedHabit("h1", "Вода");
    const out = call({
      name: "pause_habit",
      input: { habit_id: "h1" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("паузу");
  });

  it("happy: unpauses habit", () => {
    seedHabit("h1", "Вода", { paused: true });
    const out = call({
      name: "pause_habit",
      input: { habit_id: "h1", paused: false },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("повернуто з паузи");
  });

  it("неявний початок паузи = день ПРИСТРОЮ, коли київська доба вже наступна", () => {
    vi.setSystemTime(new Date("2026-04-22T22:00:00Z"));
    seedHabit("h1", "Вода");
    const out = call({ name: "pause_habit", input: { habit_id: "h1" } });
    expect(out).toContain("з 2026-04-22");
  });

  it("пише датований інтервал, а не недатований прапор", () => {
    seedHabit("h1", "Вода");
    const out = call({
      name: "pause_habit",
      input: { habit_id: "h1", from: "2026-08-10", to: "2026-08-17" },
    });
    expect(out).toContain("2026-08-10 – 2026-08-17");
    const habit = loadRoutineState().habits.find((h) => h.id === "h1");
    expect(habit?.pauseIntervals).toEqual([
      { from: "2026-08-10", to: "2026-08-17" },
    ]);
    // Головне: легасі-прапор НЕ вмикається — саме він ретроактивно
    // вимивав звичку з історії (E-3).
    expect(habit?.paused).not.toBe(true);
  });

  it("перевернутий діапазон відхиляється", () => {
    seedHabit("h1", "Вода");
    const out = call({
      name: "pause_habit",
      input: { habit_id: "h1", from: "2026-08-17", to: "2026-08-10" },
    });
    expect(out).toContain("не може бути раніше");
  });

  it.each([
    { from: "2026-04-31", to: "2026-05-02", field: "початку" },
    { from: "2026-06-27", to: "2026-06-31", field: "кінця" },
  ])(
    "не змінює звичку, якщо дати $field паузи не існує",
    ({ from, to, field }) => {
      seedHabit("h1", "Вода");
      const before = loadRoutineState();
      const out = call({
        name: "pause_habit",
        input: { habit_id: "h1", from, to },
      });

      expect(loadRoutineState()).toEqual(before);
      expect(out).toContain(`Некоректна дата ${field} паузи`);
    },
  );

  it("error: habit not found returns error", () => {
    const out = call({
      name: "pause_habit",
      input: { habit_id: "missing" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("не знайдено");
  });

  it("shape: повтор того самого діапазону — ідемпотентне повідомлення", () => {
    seedHabit("h1", "X");
    call({
      name: "pause_habit",
      input: { habit_id: "h1", from: "2026-08-10", to: "2026-08-17" },
    });
    const out = call({
      name: "pause_habit",
      input: { habit_id: "h1", from: "2026-08-10", to: "2026-08-17" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("уже");
  });
});

// ---------------------------------------------------------------------------
// reorder_habits
// ---------------------------------------------------------------------------
describe("reorder_habits", () => {
  function act(ids: string[]) {
    return handleRoutineAction({
      name: "reorder_habits",
      input: { habit_ids: ids },
    });
  }

  it("переставляє habitOrder (а не масив habits) і undo повертає порядок", () => {
    seedHabit("h1", "A");
    seedHabit("h2", "B");
    seedHabit("h3", "C");
    expect(loadRoutineState().habitOrder).toEqual(["h1", "h2", "h3"]);
    const out = act(["h3", "h1"]);
    if (typeof out !== "object" || out == null) throw new Error("no undo");
    expect(out.result).toContain("оновлено");
    expect(loadRoutineState().habitOrder).toEqual(["h3", "h1", "h2"]);
    out.undo?.();
    expect(loadRoutineState().habitOrder).toEqual(["h1", "h2", "h3"]);
  });

  it("неповний список: решта йде в порядку habitOrder, а не масиву habits", () => {
    seedHabit("A", "A");
    seedHabit("B", "B");
    seedHabit("C", "C");
    saveRoutineState({ ...loadRoutineState(), habitOrder: ["C", "B", "A"] });
    act(["B"]);
    expect(loadRoutineState().habitOrder).toEqual(["B", "C", "A"]);
  });

  it("невідомі id ігноруються і згадуються у відповіді", () => {
    seedHabit("h1", "A");
    seedHabit("h2", "B");
    const out = act(["h2", "ghost"]);
    if (typeof out !== "object" || out == null) throw new Error("no undo");
    expect(out.result).toContain("Не знайшов серед активних звичок: 1");
    expect(loadRoutineState().habitOrder).toEqual(["h2", "h1"]);
  });

  it("порядок не змінився — чесно каже про це і нічого не пише", () => {
    seedHabit("h1", "A");
    seedHabit("h2", "B");
    const out = act(["h1", "h2"]);
    expect(typeof out).toBe("string");
    expect(out).toContain("нічого не змінено");
    expect(loadRoutineState().habitOrder).toEqual(["h1", "h2"]);
  });

  it("жодного відомого id — помилка без запису", () => {
    seedHabit("h1", "A");
    const out = act(["ghost"]);
    expect(typeof out).toBe("string");
    expect(out).toContain("Жодного id");
    expect(loadRoutineState().habitOrder).toEqual(["h1"]);
  });

  it("error: empty array returns error", () => {
    const out = call({
      name: "reorder_habits",
      input: { habit_ids: [] },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("масив");
  });
});

// ---------------------------------------------------------------------------
// edit_habit · weekdays (валідація до запису)
// ---------------------------------------------------------------------------
describe("назва звички: ліміт 80 у чат-тулах", () => {
  it("create_habit відхиляє задовгу назву чесною відповіддю", () => {
    const out = call({
      name: "create_habit",
      input: { name: "а".repeat(81) },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("задовга");
    expect(loadRoutineState().habits).toHaveLength(0);
  });

  it("edit_habit відхиляє задовгу нову назву, стару довгу не чіпає", () => {
    seedHabit("h1", "б".repeat(120));
    const out = call({
      name: "edit_habit",
      input: { habit_id: "h1", name: "в".repeat(81) },
    });
    expect(out).toContain("задовга");
    expect(loadRoutineState().habits[0]?.name).toBe("б".repeat(120));
  });
});

describe("edit_habit · weekdays", () => {
  it("weekdays [7,8] — помилка без запису", () => {
    seedHabit("h1", "A", { weekdays: [1, 2] });
    const out = call({
      name: "edit_habit",
      input: { habit_id: "h1", weekdays: [7, 8] },
    });
    expect(out).toContain("0..6");
    expect(loadRoutineState().habits[0]?.weekdays).toEqual([1, 2]);
  });

  it("часткова валідність: лишає 0..6 і попереджає", () => {
    seedHabit("h1", "A", { recurrence: "weekly", weekdays: [1] });
    const out = call({
      name: "edit_habit",
      input: { habit_id: "h1", weekdays: [6, 9, 6, 0] },
    });
    expect(out).toContain("проігноровано");
    expect(loadRoutineState().habits[0]?.weekdays).toEqual([0, 6]);
  });
});

// ---------------------------------------------------------------------------
// П-13: чат-зняття відмітки глушить автовідмітку
// ---------------------------------------------------------------------------
describe("П-13: автовідмітка після чат-зняття", () => {
  const readSuppressed = (): string[] => {
    const raw = localStorage.getItem("routine_auto_mark_suppressed_v1");
    return raw ? (JSON.parse(raw).habitIds as string[]) : [];
  };

  it("complete_habit_for_date completed:false за сьогодні заглушує звичку", () => {
    seedHabit("h1", "Вода");
    call({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-22" },
    });
    expect(readSuppressed()).toEqual([]);
    call({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-22", completed: false },
    });
    expect(readSuppressed()).toEqual(["h1"]);
  });

  it("undo mark_habit_done теж глушить", () => {
    seedHabit("h1", "Вода");
    const out = handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "h1" },
    });
    if (typeof out !== "object" || out == null) throw new Error("no undo");
    out.undo?.();
    expect(readSuppressed()).toEqual(["h1"]);
  });
});

// ---------------------------------------------------------------------------
// habit_stats
// ---------------------------------------------------------------------------
describe("habit_stats", () => {
  it("happy: returns stats for existing habit", () => {
    seedHabit("h1", "Вода");
    const state = loadRoutineState();
    saveRoutineState({
      ...state,
      completions: { ...state.completions, h1: ["2026-04-22", "2026-04-21"] },
    });
    const out = call({
      name: "habit_stats",
      input: { habit_id: "h1", period_days: 7 },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Статистика");
    expect(out).toContain("Вода");
  });

  it("error: missing habit_id returns error", () => {
    const out = call({
      name: "habit_stats",
      input: { habit_id: "" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("habit_id");
  });

  it("error: habit not found returns error", () => {
    const out = call({
      name: "habit_stats",
      input: { habit_id: "missing" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("не знайдено");
  });

  it("shape: result is a multiline string with stats", () => {
    seedHabit("h1", "X");
    const out = call({
      name: "habit_stats",
      input: { habit_id: "h1" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Виконано");
    expect(out).toContain("серія");
  });

  // LOG-1 (`docs/work/specs/audits/2026-09-01-product-audit/findings.md`) —
  // `habit_stats` рахує серію тим самим гнучким алгоритмом
  // (`flexibleStreakBreakdown`), що й UI, а не жорсткою реалізацією, яка
  // обнуляла серію на першому дні без completion незалежно від skip.
  // Сценарій: сьогодні (04-22) і позавчора (04-20) виконано, а вчора
  // (04-21) стоїть «не зміг з причиною» — гнучка модель НЕ обриває серію
  // на skip-дні (канон §4: skip нейтральний, серія переживає, не росте).
  it("LOG-1: пропуск із причиною не обриває серію — той самий гнучкий алгоритм, що в UI", () => {
    seedHabit("h1", "Йога");
    const seeded = loadRoutineState();
    saveRoutineState({
      ...seeded,
      completions: {
        ...seeded.completions,
        h1: ["2026-04-20", "2026-04-22"],
      },
      skips: {
        h1: { "2026-04-21": { reason: "busy", at: "2026-04-21T08:00:00Z" } },
      },
    });
    const habit = loadRoutineState().habits.find((h) => h.id === "h1")!;

    // Незалежна перевірка тим самим доменним алгоритмом, яким рахує UI —
    // «чат = UI» на звичці зі skip-днем.
    const expectedStreak = flexibleStreakBreakdown(
      habit,
      loadRoutineState().completions["h1"],
      "2026-04-22",
      { skipsForHabit: loadRoutineState().skips?.["h1"] },
    ).days;
    expect(expectedStreak).toBe(2); // регресійний якір: 04-20 + 04-22, skip не рахується, не обриває

    const out = call({
      name: "habit_stats",
      input: { habit_id: "h1", period_days: 7 },
    });
    expect(out).toContain(`Поточна серія: ${expectedStreak} днів`);
  });

  // logic-22: гнучка звичка («1 раз на тиждень») міряється тижнями. Поденний
  // алгоритм віддавав «Поточна серія: 0 днів», бо кожен день без відмітки
  // вважав пропуском.
  it("logic-22: гнучка звичка — серія в тижнях, не в днях", () => {
    seedHabit("h1", "Басейн", {
      recurrence: "flexible",
      weeklyTargetHistory: [{ from: "2026-01-01", target: 1 }],
    });
    const seeded = loadRoutineState();
    saveRoutineState({
      ...seeded,
      completions: {
        ...seeded.completions,
        h1: ["2026-03-30", "2026-04-06", "2026-04-13", "2026-04-20"],
      },
    });
    const out = call({
      name: "habit_stats",
      input: { habit_id: "h1", period_days: 30 },
    });
    expect(out).toContain("Поточна серія: 4 тижнів поспіль");
    expect(out).toContain("Макс. серія: 4 тижнів поспіль");
    expect(out).not.toContain("Останні пропуски");
  });

  // Рішення власника 2026-11-29: у гнучкої звички знаменник дробовий, тож у
  // тексті чату лише відсоток, без «N/M».
  it("гнучка звичка: «Виконано» лише відсотком, без N/M", () => {
    seedHabit("h1", "Басейн", {
      recurrence: "flexible",
      weeklyTargetHistory: [{ from: "2026-01-01", target: 1 }],
    });
    const seeded = loadRoutineState();
    saveRoutineState({
      ...seeded,
      completions: { ...seeded.completions, h1: ["2026-04-06", "2026-04-13"] },
    });
    const out = call({
      name: "habit_stats",
      input: { habit_id: "h1", period_days: 30 },
    });
    expect(out).toMatch(/Виконано: \d+%/);
    expect(out).not.toMatch(/Виконано: \d+\/\d+/);
  });

  // П-18 (А), 2026-11-18: «не зміг» виходить зі знаменника відсотка всюди,
  // де він показується, і в чаті теж (той самий `habitCompletionRate`).
  it("П-18: день «не зміг» поза знаменником — 2/2, а не 2/3", () => {
    seedHabit("h1", "Йога");
    const seeded = loadRoutineState();
    saveRoutineState({
      ...seeded,
      completions: { ...seeded.completions, h1: ["2026-04-20", "2026-04-22"] },
      skips: {
        h1: { "2026-04-21": { reason: "busy", at: "2026-04-21T08:00:00Z" } },
      },
    });
    const out = call({
      name: "habit_stats",
      input: { habit_id: "h1", period_days: 3 },
    });
    expect(out).toContain("Виконано: 2/2 (100%)");
  });
});

// ---------------------------------------------------------------------------
// habit_trend
// ---------------------------------------------------------------------------
describe("habit_trend", () => {
  it("happy: returns trend for all habits", () => {
    seedHabit("h1", "A");
    const out = call({
      name: "habit_trend",
      input: {},
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Тренд");
  });

  it("error: no habits returns error", () => {
    const out = call({
      name: "habit_trend",
      input: {},
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("Немає");
  });

  it("error: specific habit not found returns error", () => {
    seedHabit("h1", "A");
    const out = call({
      name: "habit_trend",
      input: { habit_id: "nonexistent" },
    });
    expect(typeof out).toBe("string");
    expect(out).toContain("не знайдено");
  });

  it("several habits: adds a per-habit breakdown so the model can name the weak one", () => {
    seedHabit("h1", "Біг");
    seedHabit("h2", "Читання");
    const out = call({ name: "habit_trend", input: { period_days: 7 } });
    expect(out).toContain("По звичках:");
    expect(out).toMatch(/Біг: \d+\/\d+ \(\d+%\)/);
    expect(out).toMatch(/Читання: \d+\/\d+ \(\d+%\)/);
  });

  // П-18 (А): тижневий відсоток і розбивка по звичках на тому самому
  // знаменнику, що й модуль: заплановані дні без днів «не зміг». Раніше
  // тиждень рахувався плоско «звички × дні» (2 з 6 = 33%).
  it("П-18: «не зміг» поза знаменником і в тижні, і в розбивці", () => {
    seedHabit("h1", "Йога");
    seedHabit("h2", "Читання");
    const seeded = loadRoutineState();
    saveRoutineState({
      ...seeded,
      completions: { ...seeded.completions, h1: ["2026-04-20", "2026-04-22"] },
      skips: {
        h1: { "2026-04-21": { reason: "busy", at: "2026-04-21T08:00:00Z" } },
      },
    });
    const out = call({ name: "habit_trend", input: { period_days: 3 } });
    expect(out).toContain("Тиждень 1: 40%");
    expect(out).toContain("Йога: 2/2 (100%)");
    expect(out).toContain("Читання: 0/3 (0%)");
  });

  it("shape: result is a non-empty string", () => {
    seedHabit("h1", "X");
    const out = call({ name: "habit_trend", input: { period_days: 14 } });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// create_habit · undo
// ---------------------------------------------------------------------------
describe("create_habit · undo", () => {
  it("повертає {undo} що видаляє створену звичку", () => {
    // Stage 8 PR #057r-tombstone — routine state lives in the SQLite
    // warm cache, not localStorage. We trigger the action, snapshot
    // the cache, run undo, and assert the deletion via the cache.
    const out = handleRoutineAction({
      name: "create_habit",
      input: { name: "Біг" },
    });
    if (typeof out === "string" || out == null) {
      throw new Error(`expected undoable result, got ${typeof out}`);
    }
    expect(out.result).toContain("Біг");
    const before = loadRoutineState();
    expect(before.habits).toHaveLength(1);
    const createdId = before.habits[0]!.id;

    out.undo?.();

    const after = loadRoutineState();
    expect(
      after.habits.find((h: { id: string }) => h.id === createdId),
    ).toBeUndefined();
  });

  it("undo прибирає completions для видаленої звички (cleanup)", () => {
    const out = handleRoutineAction({
      name: "create_habit",
      input: { name: "Йога" },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");

    // Додаємо completion вручну, щоб перевірити що undo чистить його теж.
    const state = loadRoutineState();
    const createdId = state.habits[0]!.id;
    saveRoutineState({
      ...state,
      completions: {
        ...state.completions,
        [createdId]: ["2024-06-15"],
      },
    });

    out.undo?.();

    const after = loadRoutineState();
    expect(after.completions[createdId]).toBeUndefined();
    expect(after.habitOrder).not.toContain(createdId);
  });

  it("error path (порожня назва) повертає string без undo", () => {
    const out = handleRoutineAction({
      name: "create_habit",
      input: { name: "   " },
    });
    expect(typeof out).toBe("string");
  });
});

// ---------------------------------------------------------------------------
// mark_habit_done · undo
// ---------------------------------------------------------------------------
describe("mark_habit_done · undo", () => {
  it("повертає {undo} що прибирає completion для дати", () => {
    seedHabit("h1", "Вода");
    const out = handleRoutineAction({
      name: "mark_habit_done",
      // LOG-2 fix: дата має бути в межах розкладу звички.
      // `seedHabit` дефолтить `startDate: "2026-01-01"`, тож дата ДО
      // старту (як стара «2024-06-15») тепер коректно no-op-ить.
      //
      // PR-R3: і не пізніше «сьогодні». Годинник цього файлу запінено на
      // 2026-04-22 (`vi.setSystemTime` вище), а дати тут були «2026-06-15»
      // — тобто майже два місяці в МАЙБУТНЄ відносно пінованого сьогодні.
      // Тести цього не помічали, бо до заборони майбутньої відмітки дата
      // ні на що не впливала. Зсунуто в минуле відносно піна; перевіряють
      // вони, як і раніше, поведінку undo, а не дату.
      input: { habit_id: "h1", date: "2026-04-20" },
    });
    if (typeof out === "string" || out == null) {
      throw new Error(`expected undoable result, got ${typeof out}`);
    }
    const before = loadRoutineState();
    expect(before.completions["h1"]).toContain("2026-04-20");

    out.undo?.();

    const after = loadRoutineState();
    expect(after.completions["h1"] ?? []).not.toContain("2026-04-20");
  });

  it("якщо дата вже була виконана — повертає результат БЕЗ undo (no-op)", () => {
    seedHabit("h1", "Вода");
    // Перший виклик — вставляємо completion
    const first = handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "h1", date: "2026-04-20" },
    });
    expect(typeof first).toBe("object");

    // Другий виклик з тією ж датою — completion вже є, undo не потрібен
    const second = handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "h1", date: "2026-04-20" },
    });
    // Форма змінилась разом із F-12: no-op теж несе `confirm`, але undo
    // лишається відсутнім — реверсити нема чого.
    expect(typeof second === "string" || second?.undo === undefined).toBe(true);
  });

  it("undo не зачіпає інші дати того ж habit-а", () => {
    seedHabit("h1", "Вода");
    handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "h1", date: "2026-04-18" },
    });
    const out = handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "h1", date: "2026-04-20" },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");

    out.undo?.();

    const after = loadRoutineState();
    expect(after.completions["h1"]).toContain("2026-04-18");
    expect(after.completions["h1"]).not.toContain("2026-04-20");
  });

  // LOG-2 (`docs/work/specs/audits/2026-09-01-product-audit/findings.md`) —
  // раніше `mark_habit_done` писав completion незалежно від розкладу
  // звички (жодного `habitScheduledOnDate`-гейту, той самий пропуск, що
  // `applyToggleHabitCompletion` закриває). Дата ДО `startDate` звички —
  // незапланований день, тож tool має бути no-op, як чекбокс в UI.
  it("дата поза розкладом звички (до startDate) — no-op, без запису", () => {
    seedHabit("h1", "Вода"); // startDate: 2026-01-01
    const out = handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "h1", date: "2025-12-31" },
    });
    expect(typeof out).toBe("string");
    expect(loadRoutineState().completions["h1"] ?? []).not.toContain(
      "2025-12-31",
    );
  });

  // LOG-2 — відмітка «зробив» знімає «не зміг з причиною» на ту саму дату
  // (канон §5: три стани дня взаємовиключні).
  it("відмітка виконання знімає раніше поставлений skip на ту саму дату", () => {
    seedHabit("h1", "Вода");
    const seeded = loadRoutineState();
    saveRoutineState({
      ...seeded,
      skips: {
        h1: { "2026-04-15": { reason: "busy", at: "2026-04-15T08:00:00Z" } },
      },
    });
    expect(loadRoutineState().skips?.["h1"]?.["2026-04-15"]).toBeDefined();

    const out = handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "h1", date: "2026-04-15" },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");

    const after = loadRoutineState();
    expect(after.completions["h1"]).toContain("2026-04-15");
    expect(after.skips?.["h1"]?.["2026-04-15"]).toBeUndefined();

    // undo відновлює і completion, і skip.
    out.undo?.();
    const reverted = loadRoutineState();
    expect(reverted.completions["h1"] ?? []).not.toContain("2026-04-15");
    expect(reverted.skips?.["h1"]?.["2026-04-15"]).toMatchObject({
      reason: "busy",
    });
  });
});

// ---------------------------------------------------------------------------
// create_reminder · undo
// ---------------------------------------------------------------------------
describe("create_reminder · undo", () => {
  it("повертає {undo} який видаляє щойно додане нагадування", () => {
    seedHabit("h1", "Йога");
    const out = handleRoutineAction({
      name: "create_reminder",
      input: { habit_id: "h1", time: "08:00" },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");

    const before = loadRoutineState();
    expect(before.habits[0]!.reminderTimes).toEqual(["08:00"]);

    out.undo?.();
    const after = loadRoutineState();
    expect(after.habits[0]!.reminderTimes).toEqual([]);
  });

  it("якщо час уже існує — return string (no-op, без undo)", () => {
    seedHabit("h1", "Йога", { reminderTimes: ["08:00"] });
    const out = handleRoutineAction({
      name: "create_reminder",
      input: { habit_id: "h1", time: "08:00" },
    });
    expect(typeof out).toBe("string");
  });
});

// ---------------------------------------------------------------------------
// complete_habit_for_date · undo
// ---------------------------------------------------------------------------
describe("complete_habit_for_date · undo", () => {
  it("undo на mark-complete видаляє ту дату; інші дати залишаються", () => {
    seedHabit("h1", "Йога"); // startDate: 2026-01-01
    const seeded = loadRoutineState();
    saveRoutineState({
      ...seeded,
      completions: { ...seeded.completions, h1: ["2026-01-01"] },
    });
    const out = handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-01-02" },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");

    out.undo?.();
    const after = loadRoutineState();
    expect(after.completions["h1"]).toEqual(["2026-01-01"]);
  });

  // LOG-2 — той самий гейт розкладу, що для `mark_habit_done`.
  it("дата поза розкладом звички — no-op, без запису", () => {
    seedHabit("h1", "Йога"); // startDate: 2026-01-01
    const out = handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2025-12-31" },
    });
    expect(typeof out).toBe("string");
    expect(loadRoutineState().completions["h1"] ?? []).not.toContain(
      "2025-12-31",
    );
  });

  // LOG-2 — completed:true знімає «не зміг з причиною» на ту саму дату.
  it("completed:true знімає раніше поставлений skip на ту саму дату", () => {
    seedHabit("h1", "Йога");
    const seeded = loadRoutineState();
    saveRoutineState({
      ...seeded,
      skips: {
        h1: { "2026-04-15": { reason: "sick", at: "2026-04-15T08:00:00Z" } },
      },
    });
    const out = handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-04-15" },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");

    const after = loadRoutineState();
    expect(after.completions["h1"]).toContain("2026-04-15");
    expect(after.skips?.["h1"]?.["2026-04-15"]).toBeUndefined();
  });

  it("повторне виставлення дати: вже виконано → результат без undo", () => {
    seedHabit("h1", "H");
    const seeded = loadRoutineState();
    saveRoutineState({
      ...seeded,
      completions: { ...seeded.completions, h1: ["2025-01-02"] },
    });
    const out = handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2025-01-02" },
    });
    expect(typeof out === "string" || out?.undo === undefined).toBe(true);
  });

  it("undo на uncheck (completed:false) повертає дату назад", () => {
    seedHabit("h1", "H"); // startDate: 2026-01-01
    const seeded = loadRoutineState();
    saveRoutineState({
      ...seeded,
      completions: { ...seeded.completions, h1: ["2026-01-02"] },
    });
    const out = handleRoutineAction({
      name: "complete_habit_for_date",
      input: { habit_id: "h1", date: "2026-01-02", completed: false },
    });
    if (typeof out === "string" || out == null)
      throw new Error("expected object");

    out.undo?.();
    const after = loadRoutineState();
    expect(after.completions["h1"]).toContain("2026-01-02");
  });
});

// ---------------------------------------------------------------------------
// archive_habit — undo (рішення founder-а #8: оборотні дії виконуються одразу,
// але з кнопкою «скасувати»). Без undo друга половина рішення не існує.
// ---------------------------------------------------------------------------
describe("archive_habit — undo", () => {
  it("undo знімає архівацію", () => {
    seedHabit("h1", "Біг");
    const out = handleRoutineAction({
      name: "archive_habit",
      input: { habit_id: "h1" },
    } as ChatAction) as { result: string; undo: () => void };

    expect(typeof out).toBe("object");
    expect(loadRoutineState().habits.find((h) => h.id === "h1")?.archived).toBe(
      true,
    );
    out.undo?.();
    expect(loadRoutineState().habits.find((h) => h.id === "h1")?.archived).toBe(
      false,
    );
  });

  it("undo не затирає зміни, зроблені між дією і скасуванням", () => {
    // Замикання на знімок стану замість повторного читання — найтиповіша
    // помилка undo. Вона проявляється ЛИШЕ коли між дією і undo щось
    // змінилось, тобто ніколи в наївному тесті.
    seedHabit("h1", "Біг");
    seedHabit("h2", "Вода");
    const out = handleRoutineAction({
      name: "archive_habit",
      input: { habit_id: "h1" },
    } as ChatAction) as { result: string; undo: () => void };

    const mid = loadRoutineState();
    saveRoutineState({
      ...mid,
      habits: mid.habits.map((h) =>
        h.id === "h2" ? { ...h, name: "Вода 2л" } : h,
      ),
    });

    out.undo?.();
    const after = loadRoutineState();
    expect(after.habits.find((h) => h.id === "h1")?.archived).toBe(false);
    expect(after.habits.find((h) => h.id === "h2")?.name).toBe("Вода 2л");
  });

  it("undo ідемпотентний: звичка зникла — не кидає", () => {
    seedHabit("h1", "Біг");
    const out = handleRoutineAction({
      name: "archive_habit",
      input: { habit_id: "h1" },
    } as ChatAction) as { result: string; undo: () => void };
    const st = loadRoutineState();
    saveRoutineState({ ...st, habits: [] });
    expect(() => out.undo?.()).not.toThrow();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Регресія рев'ю #1209: неявна дата `mark_habit_done` мусить бути днем
// ПРИСТРОЮ, а не київським.
//
// Доти там стояв `getKyivDayKey()`, і поки межі майбутнього не існувало,
// різниця ні на що не впливала. Після PR-R3 вона стала відмовою: у поясі
// на захід від Києва ввечері київська доба вже наступна, тож неявна ціль
// потрапляла в «майбутнє», редюсер її відхиляв, і чат відповідав «не
// заплановано» на звичку, яку людина саме зараз виконала.
//
// Годинник тут пінимо в UTC-інстант, де ДВІ доби розходяться: 22:00 UTC =
// 01:00 наступного дня за Києвом. Прогін іде під TZ=UTC, тож пристрій
// бачить 2026-04-22, а Київ — уже 2026-04-23.
// ─────────────────────────────────────────────────────────────────────────
describe("mark_habit_done · неявна дата біля межі доби", () => {
  it("відмічає день ПРИСТРОЮ, коли київська доба вже наступна", () => {
    vi.setSystemTime(new Date("2026-04-22T22:00:00Z"));
    seedHabit("h1", "Вода");

    const out = handleRoutineAction({
      name: "mark_habit_done",
      input: { habit_id: "h1" },
    });

    // Головне — НЕ відмова. Зі старим `getKyivDayKey()` тут повертався б
    // рядок «не заплановано на 2026-04-23».
    expect(typeof out).not.toBe("string");
    const state = loadRoutineState();
    expect(state.completions["h1"]).toContain("2026-04-22");
    expect(state.completions["h1"]).not.toContain("2026-04-23");
  });
});

// ─────────────────────────────────────────────────────────────────────────
// logic-03 (аудит 2026-10-01, domain-logic): `edit_habit`,
// `set_habit_schedule` і `pause_habit` переписували звичку без undo, хоча
// поза `TOOL_RISK` і без підтвердження. Undo повертає лише записані тулом
// поля і лише поки в них досі значення тула (той самий принцип, що
// field-level форма редагування, `data-61`).
// ─────────────────────────────────────────────────────────────────────────
function undoOf(action: ChatAction): () => void {
  const out = handleRoutineAction(action);
  if (typeof out !== "object" || out == null || !out.undo) {
    throw new Error(`expected undoable result, got ${JSON.stringify(out)}`);
  }
  return out.undo;
}

function habitById(id: string) {
  return loadRoutineState().habits.find((h) => h.id === id);
}

describe("logic-03 · undo для перезапису звички", () => {
  it("edit_habit: undo повертає назву, розклад і дні", () => {
    seedHabit("h1", "Вода", { recurrence: "daily", weekdays: [0, 1, 2] });
    const undo = undoOf({
      name: "edit_habit",
      input: {
        habit_id: "h1",
        name: "Чай",
        recurrence: "weekly",
        weekdays: [4],
      },
    });
    expect(habitById("h1")).toMatchObject({
      name: "Чай",
      recurrence: "weekly",
      weekdays: [4],
    });
    undo();
    expect(habitById("h1")).toMatchObject({
      name: "Вода",
      recurrence: "daily",
      weekdays: [0, 1, 2],
    });
  });

  it("edit_habit: undo не відкочує поле, змінене вже після тула", () => {
    seedHabit("h1", "Вода", { recurrence: "daily" });
    const undo = undoOf({
      name: "edit_habit",
      input: { habit_id: "h1", name: "Чай", recurrence: "weekly" },
    });
    // Між дією і «скасувати» назву змінили ще раз (форма, інший пристрій).
    const state = loadRoutineState();
    saveRoutineState({
      ...state,
      habits: state.habits.map((h) =>
        h.id === "h1" ? { ...h, name: "Кава", tagIds: ["t1"] } : h,
      ),
    });
    undo();
    const habit = habitById("h1");
    expect(habit?.name).toBe("Кава");
    expect(habit?.tagIds).toEqual(["t1"]);
    expect(habit?.recurrence).toBe("daily");
  });

  it("set_habit_schedule: undo повертає попередній розклад", () => {
    seedHabit("h1", "Вода", { recurrence: "daily", weekdays: [0, 1, 2, 3] });
    const undo = undoOf({
      name: "set_habit_schedule",
      input: { habit_id: "h1", days: ["mon", "wed"] },
    });
    expect(habitById("h1")).toMatchObject({
      recurrence: "weekly",
      weekdays: [0, 2],
    });
    undo();
    expect(habitById("h1")).toMatchObject({
      recurrence: "daily",
      weekdays: [0, 1, 2, 3],
    });
  });

  it("pause_habit: undo знімає інтервал паузи, зокрема заднім числом", () => {
    seedHabit("h1", "Вода");
    const undo = undoOf({
      name: "pause_habit",
      input: { habit_id: "h1", from: "2026-04-01", to: "2026-04-20" },
    });
    expect(habitById("h1")?.pauseIntervals).toEqual([
      { from: "2026-04-01", to: "2026-04-20" },
    ]);
    undo();
    expect(habitById("h1")?.pauseIntervals ?? []).toEqual([]);
  });

  it("pause_habit(paused:false): undo повертає паузу, що діяла", () => {
    seedHabit("h1", "Вода", {
      pauseIntervals: [{ from: "2026-04-10", to: null }],
    });
    const undo = undoOf({
      name: "pause_habit",
      input: { habit_id: "h1", paused: false },
    });
    expect(habitById("h1")?.pauseIntervals).toEqual([
      { from: "2026-04-10", to: "2026-04-21" },
    ]);
    undo();
    expect(habitById("h1")?.pauseIntervals).toEqual([
      { from: "2026-04-10", to: null },
    ]);
  });

  it("undo не чіпає інші звички", () => {
    seedHabit("h1", "Вода");
    seedHabit("h2", "Сон");
    const undo = undoOf({
      name: "edit_habit",
      input: { habit_id: "h1", name: "Чай" },
    });
    const state = loadRoutineState();
    saveRoutineState({
      ...state,
      habits: state.habits.map((h) =>
        h.id === "h2" ? { ...h, name: "Сон 8 год" } : h,
      ),
    });
    undo();
    expect(habitById("h1")?.name).toBe("Вода");
    expect(habitById("h2")?.name).toBe("Сон 8 год");
  });
});
