import { afterEach, describe, expect, it, vi } from "vitest";

import {
  REMINDER_PRESETS,
  emptyHabitDraft,
  habitDraftToPatch,
  habitToDraft,
  isHabitDraftValid,
  matchReminderPreset,
  normalizeReminderTimes,
  reminderPartOf,
  routineTodayDate,
  validateHabitDraft,
  weeklyTargetChangeStart,
} from "./drafts.js";
import { habitScheduledOnDate } from "./schedule.js";
import { habitCompletionRate } from "./streaks.js";
import type { Habit } from "./types.js";
import { weeklyTargetForDate } from "./weeklyTarget.js";

describe("routine-domain/drafts", () => {
  it("зберігає дійсний старий час без нового списку нагадувань", () => {
    const draft = { ...emptyHabitDraft(), name: "Вода", timeOfDay: " 00:00 " };
    expect(habitDraftToPatch(draft)).toMatchObject({
      timeOfDay: "00:00",
      reminderTimes: [],
    });
  });

  it.each([0, 8, 2.5, Number.NaN])(
    "відхиляє невалідну тижневу ціль %s",
    (weeklyTarget) => {
      const draft = {
        ...emptyHabitDraft(),
        name: "Вода",
        recurrence: "flexible" as const,
        weeklyTarget,
      };
      expect(validateHabitDraft(draft).weeklyTarget).toBeTruthy();
      expect(isHabitDraftValid(draft)).toBe(false);
    },
  );

  it.each([1, 7])("приймає тижневу ціль на межі %s", (weeklyTarget) => {
    const draft = {
      ...emptyHabitDraft(),
      name: "Вода",
      recurrence: "flexible" as const,
      weeklyTarget,
    };
    expect(isHabitDraftValid(draft)).toBe(true);
  });

  it("відкидає неможливі години й хвилини під час відновлення нагадувань", () => {
    expect(
      normalizeReminderTimes({ reminderTimes: ["24:00", "18:75", "23:59"] }),
    ).toEqual(["23:59"]);
    expect(normalizeReminderTimes({ timeOfDay: "25:10" })).toEqual([]);
  });

  it("записує перший дійсний час, а неможливий старий час відкидає", () => {
    const draft = { ...emptyHabitDraft(), name: "Вода", timeOfDay: "25:10" };
    expect(
      habitDraftToPatch({
        ...draft,
        reminderTimes: ["08:60", " 07:30:00 ", "15:00"],
      }),
    ).toMatchObject({ reminderTimes: ["07:30", "15:00"], timeOfDay: "07:30" });
    expect(
      habitDraftToPatch({ ...draft, reminderTimes: ["24:00"] }),
    ).toMatchObject({ reminderTimes: [], timeOfDay: "" });
  });

  it("відхиляє дату завершення раніше за початок і приймає той самий день", () => {
    const draft = {
      ...emptyHabitDraft(),
      name: "Вода",
      startDate: "2027-01-04",
    };
    expect(isHabitDraftValid({ ...draft, endDate: "2027-01-03" })).toBe(false);
    expect(isHabitDraftValid({ ...draft, endDate: "2027-01-04" })).toBe(true);
  });

  it.each([0, 1.5])("відхиляє ціль лічильника %s", (countTarget) => {
    const draft = { ...emptyHabitDraft(), name: "Вода", countTarget };
    expect(validateHabitDraft(draft)).toHaveProperty("countTarget");
    expect(isHabitDraftValid(draft)).toBe(false);
  });

  it("зберігає одиницю лічильника разом із додатною цілою ціллю", () => {
    const draft = {
      ...emptyHabitDraft(),
      name: "Вода",
      countTarget: 1,
      countUnit: "  склянка  ",
    };
    expect(isHabitDraftValid(draft)).toBe(true);
    expect(habitDraftToPatch(draft)).toMatchObject({
      countTarget: 1,
      countUnit: "склянка",
    });
  });

  it("normalizeReminderTimes uses reminderTimes if valid", () => {
    expect(normalizeReminderTimes({ reminderTimes: ["08:00", "xx"] })).toEqual([
      "08:00",
    ]);
  });

  it("normalizeReminderTimes falls back to legacy timeOfDay", () => {
    expect(normalizeReminderTimes({ timeOfDay: "13:00" })).toEqual(["13:00"]);
    expect(normalizeReminderTimes({ timeOfDay: "nope" })).toEqual([]);
    expect(normalizeReminderTimes({})).toEqual([]);
  });

  it("habitDraftToPatch normalizes times and endDate", () => {
    const p = habitDraftToPatch({
      name: "  Test  ",
      emoji: "",
      tagIds: ["t1"],
      categoryId: "",
      recurrence: "daily",
      startDate: "2026-01-01",
      endDate: " ",
      timeOfDay: "20:00",
      reminderTimes: [" 08:00 ", "bad", "13:00:00"],
      weekdays: [1, 2, 3],
      paused: false,
      weeklyTarget: 3,
      weeklyTargetHistory: [],
    });
    expect(p.name).toBe("Test");
    expect(p.emoji).toBe("check");
    expect(p.categoryId).toBe(null);
    expect(p.endDate).toBe(null);
    expect(p.reminderTimes).toEqual(["08:00", "13:00"]);
    expect(p.timeOfDay).toBe("08:00");
    expect(p.weekdays).toEqual([1, 2, 3]);
  });

  it("emptyHabitDraft returns today-normalised draft", () => {
    const draft = emptyHabitDraft();
    expect(draft.name).toBe("");
    expect(draft.emoji).toBe("check");
    expect(draft.recurrence).toBe("daily");
    expect(draft.weekdays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(draft.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("routineTodayDate pins noon", () => {
    const d = routineTodayDate();
    expect(d.getHours()).toBe(12);
    expect(d.getMinutes()).toBe(0);
  });

  it("REMINDER_PRESETS exposes 5 distinct presets", () => {
    expect(REMINDER_PRESETS).toHaveLength(5);
    const ids = new Set(REMINDER_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(5);
    for (const p of REMINDER_PRESETS) {
      expect(p.times.every((t) => /^\d{2}:\d{2}$/.test(t))).toBe(true);
    }
  });

  describe("habitToDraft", () => {
    it("populates every field from an existing habit", () => {
      const habit: Habit = {
        id: "h1",
        name: "Пити воду",
        emoji: "💧",
        tagIds: ["t1", "t2"],
        categoryId: "c1",
        recurrence: "weekly",
        startDate: "2026-01-01",
        endDate: "2026-02-01",
        timeOfDay: "08:00",
        reminderTimes: ["08:00", "13:00"],
        weekdays: [1, 3, 5],
      };
      const draft = habitToDraft(habit);
      expect(draft.name).toBe("Пити воду");
      // Легасі-emoji апгрейдиться до slug (`glyphs.ts`).
      expect(draft.emoji).toBe("droplet");
      expect(draft.tagIds).toEqual(["t1", "t2"]);
      expect(draft.categoryId).toBe("c1");
      expect(draft.recurrence).toBe("weekly");
      expect(draft.startDate).toBe("2026-01-01");
      expect(draft.endDate).toBe("2026-02-01");
      expect(draft.reminderTimes).toEqual(["08:00", "13:00"]);
      expect(draft.weekdays).toEqual([1, 3, 5]);
    });

    it("fills sensible defaults when the habit is sparse", () => {
      const draft = habitToDraft({ id: "h2", name: "" });
      expect(draft.name).toBe("");
      expect(draft.emoji).toBe("check");
      expect(draft.tagIds).toEqual([]);
      expect(draft.categoryId).toBe(null);
      expect(draft.recurrence).toBe("daily");
      expect(draft.endDate).toBe("");
      expect(draft.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(draft.reminderTimes).toEqual([]);
      expect(draft.weekdays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    });

    it("falls back to legacy timeOfDay when reminderTimes is empty", () => {
      const draft = habitToDraft({
        id: "h3",
        name: "Йога",
        timeOfDay: "07:30",
      });
      expect(draft.reminderTimes).toEqual(["07:30"]);
    });
  });

  describe("validateHabitDraft", () => {
    it("returns empty errors for a valid draft", () => {
      const draft = emptyHabitDraft();
      draft.name = "Пити воду";
      expect(validateHabitDraft(draft)).toEqual({});
      expect(isHabitDraftValid(draft)).toBe(true);
    });

    it("flags an empty name", () => {
      const draft = emptyHabitDraft();
      draft.name = "   ";
      const errors = validateHabitDraft(draft);
      expect(errors.name).toBe("Додай назву звички.");
      expect(errors.weekdays).toBeUndefined();
      expect(isHabitDraftValid(draft)).toBe(false);
    });

    it("flags weekly recurrence without any selected weekdays", () => {
      const draft = emptyHabitDraft();
      draft.name = "Спорт";
      draft.recurrence = "weekly";
      draft.weekdays = [];
      const errors = validateHabitDraft(draft);
      expect(errors.weekdays).toBe("Обери хоча б один день тижня.");
      expect(errors.name).toBeUndefined();
    });

    it("ignores empty weekdays for non-weekly recurrence", () => {
      const draft = emptyHabitDraft();
      draft.name = "Читати";
      draft.recurrence = "daily";
      draft.weekdays = [];
      expect(validateHabitDraft(draft)).toEqual({});
    });

    it("після виправлення дати кінця рахує відмітку лише за день у розкладі", () => {
      const before = "2026-11-24";
      const scheduledDay = "2026-11-25";
      const after = "2026-11-26";
      const draft = {
        ...emptyHabitDraft(),
        name: "Читати",
        startDate: scheduledDay,
        endDate: before,
      };
      expect(isHabitDraftValid(draft)).toBe(false);

      const corrected = { ...draft, endDate: scheduledDay };
      expect(isHabitDraftValid(corrected)).toBe(true);
      const habit: Habit = {
        ...habitDraftToPatch(corrected),
        id: "reading",
        name: corrected.name,
      };
      const completions = [before, scheduledDay, after];
      expect(
        completions.map((day) => habitScheduledOnDate(habit, day)),
      ).toEqual([false, true, false]);
      expect(habitCompletionRate(habit, completions, before, after)).toEqual({
        completed: 1,
        scheduled: 1,
        rate: 1,
      });
    });
  });

  it("reminderPartOf відносить час до найближчої частини доби", () => {
    expect(reminderPartOf("08:00")).toBe("morning");
    expect(reminderPartOf("11:00")).toBe("afternoon");
    expect(reminderPartOf("23:00")).toBe("evening");
    expect(reminderPartOf("не-час")).toBeNull();
  });

  describe("matchReminderPreset", () => {
    // Репорт тестера: правиш 08:00 на 11:00 — і підсвітка «Ранок» гасне.
    // «Якби вона стрибала на інший час доби, то ок; а так наче чогось не
    // вистачає, коли зовсім зникає.» Тому збіг — за частиною доби.
    it("тримає підсвітку, коли час лишився в тій самій частині доби", () => {
      expect(matchReminderPreset(["07:15"])?.id).toBe("morning");
      expect(matchReminderPreset(["21:30"])?.id).toBe("evening");
    });

    it("перестрибує на сусідній пресет, коли час перейшов межу", () => {
      // Рівно випадок зі скріншота: 08:00 → 11:00. 11:00 ближче до якоря
      // 13:00, ніж до 08:00, тож засвічується «День», а не порожнеча.
      expect(matchReminderPreset(["11:00"])?.id).toBe("afternoon");
    });

    it("точні часи пресетів матчаться самі на себе", () => {
      for (const preset of REMINDER_PRESETS) {
        expect(matchReminderPreset(preset.times)?.id).toBe(preset.id);
      }
    });

    it("рахує ніч як вечір, а не як ранок", () => {
      // 23:00 по колу ближче до 20:00 (3 год), ніж до 08:00 (9 год).
      expect(matchReminderPreset(["23:00"])?.id).toBe("evening");
    });

    it("тримає складені пресети при зсуві однієї з міток", () => {
      expect(matchReminderPreset(["07:30", "21:00"])?.id).toBe("twice");
      expect(matchReminderPreset(["07:30", "12:30", "21:00"])?.id).toBe(
        "thrice",
      );
    });

    it("два часи в одній частині доби — НЕ пресет", () => {
      // Інакше чип брехав би про поточний стан, а повторний клік по ньому
      // мовчки знищив би одне з двох нагадувань.
      expect(matchReminderPreset(["08:00", "09:00"])).toBeNull();
    });

    it("порожній список і сміття не матчаться", () => {
      expect(matchReminderPreset([])).toBeNull();
      expect(matchReminderPreset(["не-час"])).toBeNull();
      expect(matchReminderPreset(["25:00"])).toBeNull();
    });
  });
});

describe("habitDraftToPatch — історія тижневої цілі (R2)", () => {
  const base = {
    name: "Біг",
    emoji: "",
    tagIds: [],
    categoryId: null,
    recurrence: "flexible" as const,
    startDate: "2026-01-05",
    endDate: "",
    timeOfDay: "",
    reminderTimes: [],
    weekdays: [],
    paused: false,
  };

  it("нова звичка: ціль діє з дати початку", () => {
    const p = habitDraftToPatch({
      ...base,
      weeklyTarget: 5,
      weeklyTargetHistory: [],
    });
    expect(p.weeklyTargetHistory).toEqual([{ from: "2026-01-05", target: 5 }]);
  });

  afterEach(() => vi.useRealTimers());

  // Середа 2026-11-25; наступний понеділок 2026-11-30.
  const WED = new Date(2026, 10, 25, 10, 0, 0);

  it.each([
    {
      label: "інший розклад",
      patch: { recurrence: "daily" as const, weeklyTarget: 4 },
    },
    {
      label: "порожня історія",
      patch: { weeklyTargetHistory: [], weeklyTarget: 4 },
    },
    {
      label: "майбутній початок",
      patch: { startDate: "2026-12-02", weeklyTarget: 4 },
    },
    { label: "та сама ціль", patch: {} },
  ])("не показує підпис про зміну з наступного тижня: $label", ({ patch }) => {
    const draft = {
      ...base,
      weeklyTarget: 3,
      weeklyTargetHistory: [{ from: "2026-01-05", target: 3 }],
      ...patch,
    };
    expect(weeklyTargetChangeStart(draft, "2026-11-25")).toBeNull();
  });

  it("редагує майбутню ціль від дати початку й зберігає попередню історію", () => {
    vi.useFakeTimers({ now: WED });
    const history = [
      { from: "2026-10-05", target: 2 },
      { from: "2026-12-02", target: 3 },
    ];
    const draft = {
      ...base,
      startDate: "2026-12-02",
      weeklyTarget: 3,
      weeklyTargetHistory: history,
    };
    expect(
      habitDraftToPatch(draft, { editing: true }).weeklyTargetHistory,
    ).toBe(history);
    expect(
      habitDraftToPatch({ ...draft, weeklyTarget: 4 }, { editing: true })
        .weeklyTargetHistory,
    ).toEqual([
      { from: "2026-10-05", target: 2 },
      { from: "2026-12-02", target: 4 },
    ]);
  });

  it("редагування зі зміною цілі пише from = понеділок наступного тижня", () => {
    vi.useFakeTimers({ now: WED });
    const p = habitDraftToPatch(
      {
        ...base,
        weeklyTarget: 5,
        weeklyTargetHistory: [{ from: "2026-01-05", target: 3 }],
      },
      { editing: true },
    );
    expect(p.weeklyTargetHistory).toEqual([
      { from: "2026-01-05", target: 3 },
      { from: "2026-11-30", target: 5 },
    ]);
  });

  it("у понеділок зміна теж діє з наступного понеділка", () => {
    vi.useFakeTimers({ now: new Date(2026, 10, 30, 10, 0, 0) });
    const p = habitDraftToPatch(
      {
        ...base,
        weeklyTarget: 2,
        weeklyTargetHistory: [{ from: "2026-01-05", target: 3 }],
      },
      { editing: true },
    );
    expect(p.weeklyTargetHistory).toEqual([
      { from: "2026-01-05", target: 3 },
      { from: "2026-12-07", target: 2 },
    ]);
  });

  it("друга зміна за тиждень замінює запис, не плодить дублікат", () => {
    vi.useFakeTimers({ now: WED });
    const p = habitDraftToPatch(
      {
        ...base,
        weeklyTarget: 6,
        weeklyTargetHistory: [
          { from: "2026-01-05", target: 3 },
          { from: "2026-11-30", target: 5 },
        ],
      },
      { editing: true },
    );
    expect(p.weeklyTargetHistory).toEqual([
      { from: "2026-01-05", target: 3 },
      { from: "2026-11-30", target: 6 },
    ]);
  });

  it("повернення старої цілі до понеділка прибирає майбутній запис", () => {
    vi.useFakeTimers({ now: WED });
    const p = habitDraftToPatch(
      {
        ...base,
        weeklyTarget: 3,
        weeklyTargetHistory: [
          { from: "2026-01-05", target: 3 },
          { from: "2026-11-30", target: 5 },
        ],
      },
      { editing: true },
    );
    expect(p.weeklyTargetHistory).toEqual([{ from: "2026-01-05", target: 3 }]);
  });

  it("відкладена зміна переживає редагування інших полів", () => {
    vi.useFakeTimers({ now: WED });
    const hist = [
      { from: "2026-01-05", target: 3 },
      { from: "2026-11-30", target: 5 },
    ];
    const draft = habitToDraft({
      id: "h",
      name: "Біг",
      recurrence: "flexible",
      startDate: "2026-01-05",
      weeklyTargetHistory: hist,
    } as Habit);
    expect(draft.weeklyTarget).toBe(5);
    const p = habitDraftToPatch(draft, { editing: true });
    expect(p.weeklyTargetHistory).toEqual(hist);
  });

  it("поточний тиждень дораховується за старою ціллю: предикат дня, відсоток", () => {
    vi.useFakeTimers({ now: WED });
    const p = habitDraftToPatch(
      {
        ...base,
        weeklyTarget: 5,
        weeklyTargetHistory: [{ from: "2026-01-05", target: 3 }],
      },
      { editing: true },
    );
    const habit = { id: "h", name: "Біг", ...p } as unknown as Habit;
    expect(weeklyTargetForDate(habit, "2026-11-29")).toBe(3);
    expect(weeklyTargetForDate(habit, "2026-11-30")).toBe(5);
    // Тиждень 23-29.11, ціль 3: після трьох відміток день ховається.
    expect(
      habitScheduledOnDate(habit, "2026-11-28", { weekDoneCount: 3 }),
    ).toBe(false);
    expect(
      habitScheduledOnDate(habit, "2026-11-28", { weekDoneCount: 2 }),
    ).toBe(true);
    // Тиждень 23-29.11 закритий з трьох відміток: 100%, а не 3/5.
    const r = habitCompletionRate(
      habit,
      ["2026-11-23", "2026-11-24", "2026-11-25"],
      "2026-11-23",
      "2026-11-29",
      { pausedFrom: "2026-11-30", todayKey: "2026-11-30" },
    );
    expect(r.completed).toBeCloseTo(r.scheduled, 9);
    expect(r.scheduled).toBeCloseTo(3, 9);
  });

  it("легасі-запис із from посеред тижня лишається як є", () => {
    vi.useFakeTimers({ now: WED });
    const hist = [
      { from: "2026-01-05", target: 3 },
      { from: "2026-11-25", target: 4 },
    ];
    const p = habitDraftToPatch(
      { ...base, weeklyTarget: 4, weeklyTargetHistory: hist },
      { editing: true },
    );
    expect(p.weeklyTargetHistory).toEqual(hist);
  });

  it("редагування без зміни цілі не чіпає історію", () => {
    const hist = [
      { from: "2026-01-05", target: 3 },
      { from: "2026-02-02", target: 4 },
    ];
    const p = habitDraftToPatch(
      { ...base, weeklyTarget: 4, weeklyTargetHistory: hist },
      { editing: true },
    );
    expect(p.weeklyTargetHistory).toEqual(hist);
  });
  it("виклик без `editing` (мобільна форма) не переписує історію цілей", () => {
    vi.useFakeTimers({ now: WED });
    const hist = [
      { from: "2026-11-02", target: 3 },
      { from: "2026-11-30", target: 5 },
    ];
    const habit = {
      id: "h",
      name: "Біг",
      recurrence: "flexible",
      startDate: "2026-11-02",
      weeklyTargetHistory: hist,
    } as Habit;
    const draft = { ...habitToDraft(habit), name: "Біг зранку" };
    expect(draft.weeklyTarget).toBe(5);
    // Обидва call-site-и: без опції і з `editing: true`.
    expect(habitDraftToPatch(draft).weeklyTargetHistory).toEqual(hist);
    expect(
      habitDraftToPatch(draft, { editing: true }).weeklyTargetHistory,
    ).toEqual(hist);
  });

  it("звичка, що ще не стартувала: форма показує ціль першого запису", () => {
    vi.useFakeTimers({ now: WED });
    const habit = {
      id: "h",
      name: "Біг",
      recurrence: "flexible",
      startDate: "2026-12-21",
      weeklyTargetHistory: [{ from: "2026-12-21", target: 5 }],
    } as Habit;
    const draft = habitToDraft(habit);
    expect(draft.weeklyTarget).toBe(5);
    // Перейменування не пише дефолт 3.
    expect(
      habitDraftToPatch({ ...draft, name: "Інша" }, { editing: true })
        .weeklyTargetHistory,
    ).toEqual([{ from: "2026-12-21", target: 5 }]);
  });

  it("щойно створена звичка: зміна цілі замінює запис, а не відкладається", () => {
    vi.useFakeTimers({ now: WED });
    // startDate у поточному тижні (Пн 2026-11-23).
    const draft = {
      ...base,
      startDate: "2026-11-24",
      weeklyTarget: 2,
      weeklyTargetHistory: [{ from: "2026-11-24", target: 3 }],
    };
    expect(
      habitDraftToPatch(draft, { editing: true }).weeklyTargetHistory,
    ).toEqual([{ from: "2026-11-24", target: 2 }]);
    // Підпис «Нова ціль діятиме з понеділка…» у цьому випадку не потрібен.
    expect(weeklyTargetChangeStart(draft, "2026-11-25")).toBeNull();
    // Звичка зі стартом у майбутньому: те саме.
    const future = {
      ...draft,
      startDate: "2026-12-14",
      weeklyTargetHistory: [{ from: "2026-12-14", target: 3 }],
    };
    expect(
      habitDraftToPatch(future, { editing: true }).weeklyTargetHistory,
    ).toEqual([{ from: "2026-12-14", target: 2 }]);
    // Звичка зі стартом у минулому тижні: відкладення як і раніше.
    const old = {
      ...draft,
      startDate: "2026-11-16",
      weeklyTargetHistory: [{ from: "2026-11-16", target: 3 }],
    };
    expect(weeklyTargetChangeStart(old, "2026-11-25")).toBe("2026-11-30");
  });
});
