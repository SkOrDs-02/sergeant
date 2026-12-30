import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("./sqliteWriter/index.js", () => ({
  isFizrukDualWriteRegistered: () => mockRegistered(),
}));

vi.mock("./sqliteReader.js", () => ({
  getCachedFizrukSqliteState: () => mockCache(),
}));

const mockRegistered = vi.fn<() => boolean>();
const mockCache = vi.fn();

import {
  EMPTY_FIZRUK_DUAL_WRITE_STATE,
  extractCustomExerciseSnapshots,
  extractDailyLogSnapshots,
  extractMeasurementSnapshots,
  extractMonthlyPlanSnapshot,
  extractProgramsSnapshot,
  extractWorkoutSnapshots,
  extractWorkoutTemplateSnapshots,
  peekFizrukDualWriteState,
} from "./fizrukDualWriteState";
import { diffFizrukDualWriteOps } from "./sqliteWriter/diff/index.js";

beforeEach(() => {
  mockRegistered.mockReset();
  mockCache.mockReset();
});

describe("EMPTY_FIZRUK_DUAL_WRITE_STATE", () => {
  it("has all empty slots", () => {
    expect(EMPTY_FIZRUK_DUAL_WRITE_STATE).toEqual({
      workouts: [],
      customExercises: [],
      measurements: [],
      dailyLog: [],
      monthlyPlan: null,
      workoutTemplates: [],
      injuries: [],
      customActivities: [],
      programs: null,
      exercisePrefs: [],
      exerciseAliases: [],
      exerciseNotes: [],
    });
  });
});

describe("extractWorkoutSnapshots", () => {
  it("skips falsy / id-less entries", () => {
    const out = extractWorkoutSnapshots([
      null as never,
      {} as never,
      { id: "w1", startedAt: "2024-01-01T00:00:00Z" } as never,
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.id).toBe("w1");
  });

  it("flattens nested items, sets, groups, checklists and wellbeing", () => {
    const [snap] = extractWorkoutSnapshots([
      {
        id: "w1",
        startedAt: "2024-01-01T00:00:00Z",
        endedAt: null,
        items: [
          {
            id: "i1",
            exerciseId: "e1",
            nameUk: "Жим",
            primaryGroup: "chest",
            musclesPrimary: ["pec"],
            musclesSecondary: ["tri"],
            type: "strength",
            sets: [{ weightKg: 50, reps: 5, rpe: 8 }],
            durationSec: 30,
            distanceM: 100,
          },
        ],
        groups: [{ id: "g1", itemIds: ["i1"] }],
        warmup: [{ id: "c1", done: true, label: "stretch" }],
        cooldown: [{ id: "c2", done: false, label: "walk" }],
        note: "ok",
        wellbeing: { energy: 4, mood: 5 },
      } as never,
    ]);
    expect(snap!.items[0]!.sets).toEqual([{ weightKg: 50, reps: 5, rpe: 8 }]);
    expect(snap!.items[0]!.durationSec).toBe(30);
    expect(snap!.groups).toEqual([{ id: "g1", itemIds: ["i1"] }]);
    expect(snap!.warmup).toEqual([{ id: "c1", done: true, label: "stretch" }]);
    expect(snap!.wellbeing).toEqual({ energy: 4, mood: 5 });
  });

  it("проводить sleep/soreness і chosenVariant крізь БІЛИЙ СПИСОК", () => {
    // Найдорожчий баг цієї фічі — мовчазна втрата: `WorkoutWellbeing` має
    // індексну сигнатуру, тож нове поле типізується без правок конвертера і
    // просто зникає по дорозі в SQLite. Типи зелені, тести зелені, гине
    // лише продукт (той самий сценарій, що в AI-DANGER у sqliteReader).
    // Цей тест існує рівно для того, щоб такий пропуск був червоним.
    const [snap] = extractWorkoutSnapshots([
      {
        id: "w3",
        startedAt: "2026-09-02T10:00:00Z",
        endedAt: null,
        items: [
          {
            id: "i1",
            exerciseId: "squat",
            nameUk: "Присідання",
            primaryGroup: "legs",
            musclesPrimary: [],
            musclesSecondary: [],
            type: "strength",
            chosenVariant: "easier",
          },
        ],
        groups: [],
        warmup: null,
        cooldown: null,
        note: "",
        wellbeing: { energy: 4, mood: 5, sleep: 2, soreness: 1 },
      } as never,
    ]);
    expect(snap!.wellbeing).toEqual({
      energy: 4,
      mood: 5,
      sleep: 2,
      soreness: 1,
    });
    expect(snap!.items[0]!["chosenVariant"]).toBe("easier");
  });

  it("проводить тип виміру й секунди/метри підходу крізь БІЛИЙ СПИСОК", () => {
    // Спека fizruk-exercise-measure-type: без цього утримання після
    // перезавантаження ставали «0 кг × 0», а тип — силовим.
    const [snap] = extractWorkoutSnapshots([
      {
        id: "w4",
        startedAt: "2026-11-18T10:00:00Z",
        endedAt: null,
        items: [
          {
            id: "i1",
            exerciseId: "plank",
            nameUk: "Планка",
            primaryGroup: "core",
            musclesPrimary: [],
            musclesSecondary: [],
            type: "time",
            measure: "time",
            sets: [
              { weightKg: 0, reps: 0, durationSec: 30 },
              { weightKg: 0, reps: 0, distanceM: 400 },
            ],
          },
        ],
        groups: [],
        warmup: null,
        cooldown: null,
        note: "",
      } as never,
    ]);
    const item = snap!.items[0]!;
    expect(item["measure"]).toBe("time");
    expect(item.sets).toEqual([
      { weightKg: 0, reps: 0, durationSec: 30 },
      { weightKg: 0, reps: 0, distanceM: 400 },
    ]);
  });

  it("defaults missing fields safely", () => {
    const [snap] = extractWorkoutSnapshots([
      { id: "w2", items: [{ id: "i", exerciseId: "" }] } as never,
    ]);
    expect(snap!.startedAt).toBe("");
    expect(snap!.warmup).toBeNull();
    expect(snap!.wellbeing).toBeNull();
    expect(snap!.items[0]!.type).toBe("strength");
  });

  it("carries group type and restSec through the snapshot", () => {
    const [snap] = extractWorkoutSnapshots([
      {
        id: "w3",
        startedAt: "2024-01-01T00:00:00Z",
        items: [{ id: "i1", exerciseId: "e1" }],
        groups: [{ id: "g1", itemIds: ["i1"], type: "circuit", restSec: 90 }],
      } as never,
    ]);
    expect(snap!.groups).toEqual([
      { id: "g1", itemIds: ["i1"], type: "circuit", restSec: 90 },
    ]);
  });

  it("omits group type/restSec when the source group lacks them", () => {
    const [snap] = extractWorkoutSnapshots([
      {
        id: "w4",
        startedAt: "2024-01-01T00:00:00Z",
        items: [{ id: "i1", exerciseId: "e1" }],
        groups: [{ id: "g1", itemIds: ["i1"] }],
      } as never,
    ]);
    expect(snap!.groups).toEqual([{ id: "g1", itemIds: ["i1"] }]);
    expect(snap!.groups[0]).not.toHaveProperty("type");
    expect(snap!.groups[0]).not.toHaveProperty("restSec");
  });

  it("drops an invalid group type and a non-numeric restSec", () => {
    const [snap] = extractWorkoutSnapshots([
      {
        id: "w5",
        startedAt: "2024-01-01T00:00:00Z",
        items: [{ id: "i1", exerciseId: "e1" }],
        groups: [{ id: "g1", itemIds: ["i1"], type: "bogus", restSec: "90" }],
      } as never,
    ]);
    expect(snap!.groups).toEqual([{ id: "g1", itemIds: ["i1"] }]);
  });
});

describe("extractCustomExerciseSnapshots", () => {
  it("keeps only id-bearing objects and stringifies id", () => {
    const out = extractCustomExerciseSnapshots([
      null as never,
      { id: 7, name: "x" } as never,
    ]);
    expect(out).toEqual([{ id: "7", name: "x" }]);
  });
});

describe("extractMeasurementSnapshots", () => {
  it("requires id and at", () => {
    expect(extractMeasurementSnapshots([{ id: "m1" } as never])).toHaveLength(
      0,
    );
  });

  it("coalesces bicepLCm/bicepRCm into bicepCm", () => {
    const [snap] = extractMeasurementSnapshots([
      { id: "m1", at: "2024-01-01", bicepLCm: 30 } as never,
    ]);
    expect((snap as Record<string, unknown>)["bicepCm"]).toBe(30);
  });

  it("keeps explicit bicepCm untouched", () => {
    const [snap] = extractMeasurementSnapshots([
      { id: "m1", at: "2024-01-01", bicepCm: 40, bicepLCm: 30 } as never,
    ]);
    expect((snap as Record<string, unknown>)["bicepCm"]).toBe(40);
  });
});

describe("extractDailyLogSnapshots", () => {
  it("requires id and at and coalesces moodScore over mood", () => {
    const [snap] = extractDailyLogSnapshots([
      {
        id: "d1",
        at: "2024-01-01",
        weightKg: 80,
        sleepHours: 7,
        energyLevel: 3,
        moodScore: 4,
        mood: 1,
        note: "hi",
      },
    ]);
    expect(snap).toEqual({
      id: "d1",
      at: "2024-01-01",
      weightKg: 80,
      sleepHours: 7,
      energyLevel: 3,
      mood: 4,
      note: "hi",
    });
  });

  it("falls back to mood and coerces invalid numbers to null", () => {
    const [snap] = extractDailyLogSnapshots([
      {
        id: "d2",
        at: "x",
        mood: 2,
        weightKg: "bad" as never,
        note: 5 as never,
      },
    ]);
    expect(snap!.mood).toBe(2);
    expect(snap!.weightKg).toBeNull();
    expect(snap!.note).toBe("");
  });
});

describe("extractMonthlyPlanSnapshot", () => {
  it("returns null for nullish input", () => {
    expect(extractMonthlyPlanSnapshot(null)).toBeNull();
    expect(extractMonthlyPlanSnapshot(undefined)).toBeNull();
  });

  it("clamps reminder hour/minute and filters invalid days", () => {
    const snap = extractMonthlyPlanSnapshot({
      reminderEnabled: false,
      reminderHour: 99,
      reminderMinute: -5,
      days: {
        "2024-01-01": { templateId: "t1" },
        "2024-01-02": { templateId: 5 as never },
      },
    });
    const parsed = JSON.parse(snap!.dataJson);
    expect(parsed.reminderEnabled).toBe(false);
    // 99 is finite → clamped to the 0..23 ceiling.
    expect(parsed.reminderHour).toBe(23);
    // -5 is finite → clamped to the 0 floor.
    expect(parsed.reminderMinute).toBe(0);
    expect(parsed.days).toEqual({ "2024-01-01": { templateId: "t1" } });
  });

  it("defaults reminderEnabled true when not explicitly false", () => {
    const snap = extractMonthlyPlanSnapshot({ reminderHour: 6 });
    const parsed = JSON.parse(snap!.dataJson);
    expect(parsed.reminderEnabled).toBe(true);
    expect(parsed.reminderHour).toBe(6);
  });

  it("defaults hour to 18 / minute to 0 when non-finite, days to {} when absent", () => {
    const snap = extractMonthlyPlanSnapshot({
      reminderHour: NaN,
      reminderMinute: NaN,
    });
    const parsed = JSON.parse(snap!.dataJson);
    expect(parsed.reminderHour).toBe(18);
    expect(parsed.reminderMinute).toBe(0);
    expect(parsed.days).toEqual({});
  });
});

describe("extractWorkoutTemplateSnapshots", () => {
  it("filters non-string exerciseIds and defaults timestamps", () => {
    const [snap] = extractWorkoutTemplateSnapshots([
      {
        id: "t1",
        name: "PPL",
        exerciseIds: ["a", 5 as never, "b"],
        groups: [{ id: "g" }],
      },
    ]);
    expect(snap).toEqual({
      id: "t1",
      name: "PPL",
      exerciseIds: ["a", "b"],
      groups: [{ id: "g" }],
      updatedAt: "",
      lastUsedAt: null,
    });
  });

  it("skips id-less templates", () => {
    expect(extractWorkoutTemplateSnapshots([{ name: "x" }])).toHaveLength(0);
  });
});

describe("peekFizrukDualWriteState", () => {
  it("returns null when dual-write is not registered", () => {
    mockRegistered.mockReturnValue(false);
    expect(peekFizrukDualWriteState()).toBeNull();
  });

  it("returns null when the cache read throws", () => {
    mockRegistered.mockReturnValue(true);
    mockCache.mockImplementation(() => {
      throw new Error("boom");
    });
    expect(peekFizrukDualWriteState()).toBeNull();
  });

  it("maps the cached state through the extractors", () => {
    mockRegistered.mockReturnValue(true);
    mockCache.mockReturnValue({
      workouts: [{ id: "w1", startedAt: "2024-01-01T00:00:00Z" }],
      customExercises: [{ id: "e1" }],
      measurements: [{ id: "m1", at: "2024-01-01" }],
      dailyLog: [{ id: "d1", at: "2024-01-01" }],
      monthlyPlan: { reminderHour: 8 },
      programs: { activeProgramId: "ppl" },
      workoutTemplates: [{ id: "t1", name: "T" }],
    });
    const state = peekFizrukDualWriteState();
    expect(state!.programs).toEqual({ activeProgramId: "ppl" });
    expect(state!.workouts).toHaveLength(1);
    expect(state!.customExercises).toEqual([{ id: "e1" }]);
    expect(state!.measurements).toHaveLength(1);
    expect(state!.dailyLog).toHaveLength(1);
    expect(state!.monthlyPlan).not.toBeNull();
    expect(state!.workoutTemplates).toHaveLength(1);
  });

  it("tolerates missing optional cache slots", () => {
    mockRegistered.mockReturnValue(true);
    mockCache.mockReturnValue({
      workouts: [],
      customExercises: [],
      measurements: [],
    });
    const state = peekFizrukDualWriteState();
    expect(state!.dailyLog).toEqual([]);
    expect(state!.monthlyPlan).toBeNull();
    expect(state!.programs).toBeNull();
    expect(state!.workoutTemplates).toEqual([]);
  });
});

describe("extractProgramsSnapshot", () => {
  it("keeps null (no row yet) distinct from a cleared choice", () => {
    expect(extractProgramsSnapshot(null)).toBeNull();
    expect(extractProgramsSnapshot(undefined)).toBeNull();
    expect(extractProgramsSnapshot({ activeProgramId: null })).toEqual({
      activeProgramId: null,
    });
  });

  it("normalises empty and non-string ids to null", () => {
    expect(extractProgramsSnapshot({ activeProgramId: "" })).toEqual({
      activeProgramId: null,
    });
    expect(extractProgramsSnapshot({ activeProgramId: "ppl" })).toEqual({
      activeProgramId: "ppl",
    });
  });
});

describe("extractWorkoutSnapshots × diffFizrukDualWriteOps (rel-09)", () => {
  // Регресія аудиту 2026-10-01: `toWorkoutSnapshot` щоразу будує нові масиви,
  // а diff порівнював їх за посиланням - тож кожне тренування історії стало
  // upsert-ом на будь-яку правку. Тут обидва боки збираються ДВОМА окремими
  // викликами екстрактора з однакових даних, як це робить persist.
  const makeWorkouts = (thirdWeightKg: number) =>
    ["w1", "w2", "w3"].map((id) => ({
      id,
      startedAt: "2026-09-0" + id.slice(1) + "T10:00:00Z",
      endedAt: "2026-09-0" + id.slice(1) + "T11:00:00Z",
      items: [
        {
          id: id + "-i1",
          exerciseId: "bench",
          nameUk: "Жим",
          primaryGroup: "chest",
          musclesPrimary: ["pec"],
          musclesSecondary: ["tri"],
          type: "strength",
          sets: [
            {
              weightKg: id === "w3" ? thirdWeightKg : 50,
              reps: 5,
              rpe: 8,
            },
          ],
        },
      ],
      groups: [{ id: id + "-g1", itemIds: [id + "-i1"] }],
      warmup: [{ id: id + "-c1", done: true, label: "stretch" }],
      cooldown: null,
      note: "",
      wellbeing: { energy: 4, mood: 5 },
      kcalBurned: 200,
    }));

  const state = (workouts: ReturnType<typeof makeWorkouts>) => ({
    ...EMPTY_FIZRUK_DUAL_WRITE_STATE,
    workouts: extractWorkoutSnapshots(workouts as never),
  });

  it("не емітить жодних оп-ів, коли історія не змінилась", () => {
    const ops = diffFizrukDualWriteOps(
      state(makeWorkouts(50)),
      state(makeWorkouts(50)),
    );
    expect(ops).toEqual([]);
  });

  it("зміна ваги одного сету дає рівно один workout-upsert", () => {
    const ops = diffFizrukDualWriteOps(
      state(makeWorkouts(50)),
      state(makeWorkouts(55)),
    );
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({
      kind: "workout-upsert",
      workout: { id: "w3" },
    });
  });
});
