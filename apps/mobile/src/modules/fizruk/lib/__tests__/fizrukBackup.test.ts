/**
 * Full-backup helper coverage for mobile Fizruk.
 */
import {
  CUSTOM_EXERCISES_KEY,
  MEASUREMENTS_STORAGE_KEY,
  MONTHLY_PLAN_STORAGE_KEY,
  SELECTED_TEMPLATE_STORAGE_KEY,
  TEMPLATES_STORAGE_KEY,
  WORKOUTS_STORAGE_KEY,
} from "@sergeant/fizruk-domain/constants";
import {
  serializeCustomExercisesToStorage,
  serializeWorkoutsToStorage,
  type FizrukData,
  type Workout,
} from "@sergeant/fizruk-domain";

const mockSafeReadStringLS = jest.fn();
const mockSafeWriteLS = jest.fn();
const mockDualWriteFizrukState = jest.fn();
const mockGetCachedFizrukSqliteState = jest.fn();
const mockExtractCustomExerciseSnapshots = jest.fn<unknown, [unknown]>(
  (items) => items,
);
const mockExtractMeasurementSnapshots = jest.fn<unknown, [unknown]>(
  (items) => items,
);
const mockExtractMonthlyPlanSnapshot = jest.fn<unknown, [unknown]>(
  (plan) => plan,
);
const mockExtractWorkoutSnapshots = jest.fn((items: Workout[]) =>
  jest
    .requireActual<typeof import("../fizrukDualWriteState")>(
      "../fizrukDualWriteState",
    )
    .extractWorkoutSnapshots(items),
);
const mockExtractWorkoutTemplateSnapshots = jest.fn<unknown, [unknown]>(
  (items) => items,
);

jest.mock("@/lib/storage", () => ({
  safeReadStringLS: (...args: unknown[]) => mockSafeReadStringLS(...args),
  safeWriteLS: (...args: unknown[]) => mockSafeWriteLS(...args),
}));

jest.mock("../sqliteReader", () => ({
  assertFizrukBackupSnapshotReady: jest.fn(),
  getCachedFizrukSqliteState: () => mockGetCachedFizrukSqliteState(),
}));

jest.mock("../sqliteWriter", () => ({
  dualWriteFizrukState: (...args: unknown[]) =>
    mockDualWriteFizrukState(...args),
}));

jest.mock("../fizrukDualWriteState", () => ({
  ...jest.requireActual("../fizrukDualWriteState"),
  extractCustomExerciseSnapshots: (items: unknown) =>
    mockExtractCustomExerciseSnapshots(items),
  extractMeasurementSnapshots: (items: unknown) =>
    mockExtractMeasurementSnapshots(items),
  extractMonthlyPlanSnapshot: (plan: unknown) =>
    mockExtractMonthlyPlanSnapshot(plan),
  extractWorkoutSnapshots: (items: Workout[]) =>
    mockExtractWorkoutSnapshots(items),
  extractWorkoutTemplateSnapshots: (items: unknown) =>
    mockExtractWorkoutTemplateSnapshots(items),
}));

import {
  applyFizrukFullBackupPayload,
  buildFizrukFullBackupPayload,
  FIZRUK_FULL_BACKUP_KEYS,
} from "../fizrukBackup";

describe("fizrukBackup (mobile)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-05-07T08:09:10.000Z"));
    jest.clearAllMocks();
    mockSafeWriteLS.mockReset().mockReturnValue(true);
    mockDualWriteFizrukState.mockReset().mockResolvedValue({
      status: "applied",
      result: { applied: 1, errored: 0, skipped: 0 },
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("exports SQLite cache slices in the legacy full-backup key shape", () => {
    mockSafeReadStringLS.mockReturnValue("tpl-selected");
    mockGetCachedFizrukSqliteState.mockReturnValue({
      workouts: [{ id: "w1" }],
      customExercises: [{ id: "custom1" }],
      measurements: [{ id: "m1", at: "2026-05-07T07:00:00.000Z" }],
      dailyLog: [],
      monthlyPlan: {
        reminderEnabled: true,
        reminderHour: 18,
        reminderMinute: 30,
        days: { "2026-05-07": { templateId: "tpl1" } },
      },
      workoutTemplates: [{ id: "tpl1" }],
      programs: null,
      planTemplate: null,
      wellbeing: [],
      refreshedAt: "2026-05-07T08:00:00.000Z",
    });

    const payload = buildFizrukFullBackupPayload();

    expect(payload.kind).toBe("fizruk-full-backup");
    expect(payload.schemaVersion).toBe(1);
    expect(payload.exportedAt).toBe("2026-05-07T08:09:10.000Z");
    expect(payload.data[WORKOUTS_STORAGE_KEY]).toBe('[{"id":"w1"}]');
    expect(payload.data[CUSTOM_EXERCISES_KEY]).toBe('[{"id":"custom1"}]');
    expect(payload.data[MEASUREMENTS_STORAGE_KEY]).toBe(
      '[{"id":"m1","at":"2026-05-07T07:00:00.000Z"}]',
    );
    expect(payload.data[TEMPLATES_STORAGE_KEY]).toBe('[{"id":"tpl1"}]');
    expect(payload.data[MONTHLY_PLAN_STORAGE_KEY]).toContain(
      '"reminderHour":18',
    );
    expect(payload.data[SELECTED_TEMPLATE_STORAGE_KEY]).toBe("tpl-selected");
    expect(mockSafeReadStringLS).toHaveBeenCalledWith(
      SELECTED_TEMPLATE_STORAGE_KEY,
      null,
    );
    expect(FIZRUK_FULL_BACKUP_KEYS).toContain(WORKOUTS_STORAGE_KEY);
  });

  it("returns null for cache slices that cannot be stringified", () => {
    const circular: { self?: unknown } = {};
    circular.self = circular;
    mockSafeReadStringLS.mockReturnValue(null);
    mockGetCachedFizrukSqliteState.mockReturnValue({
      workouts: circular,
      customExercises: [],
      measurements: [],
      dailyLog: [],
      monthlyPlan: null,
      workoutTemplates: [],
      programs: null,
      planTemplate: null,
      wellbeing: [],
      refreshedAt: "2026-05-07T08:00:00.000Z",
    });

    const payload = buildFizrukFullBackupPayload();

    expect(payload.data[WORKOUTS_STORAGE_KEY]).toBeNull();
    expect(payload.data[MONTHLY_PLAN_STORAGE_KEY]).toBeNull();
  });

  it("refuses to export an unread SQLite cache and allows a retry after loading", () => {
    const emptyCache = {
      workouts: [],
      customExercises: [],
      measurements: [],
      dailyLog: [],
      monthlyPlan: null,
      workoutTemplates: [],
      programs: null,
    };
    mockGetCachedFizrukSqliteState.mockReturnValueOnce({
      ...emptyCache,
      refreshedAt: null,
    });
    expect(buildFizrukFullBackupPayload).toThrow(/Фізрука ще завантажуються/);

    mockGetCachedFizrukSqliteState.mockReturnValueOnce({
      ...emptyCache,
      refreshedAt: "2026-05-07T08:00:00.000Z",
    });
    expect(buildFizrukFullBackupPayload().data[MEASUREMENTS_STORAGE_KEY]).toBe(
      "[]",
    );
  });

  it("round-trips daily log entries and a selected program in web-compatible slots", async () => {
    const entry = {
      id: "log",
      at: "2026-05-07T07:00:00.000Z",
      weightKg: 81.4,
      sleepHours: 7.5,
      energyLevel: 3,
      mood: 4,
      note: "Прогулянка",
    };
    const programs = { activeProgramId: "existing-program" };
    mockGetCachedFizrukSqliteState.mockReturnValueOnce({
      workouts: [],
      customExercises: [],
      measurements: [],
      dailyLog: [entry],
      monthlyPlan: null,
      workoutTemplates: [],
      programs,
      refreshedAt: "2026-05-07T08:00:00.000Z",
    });

    const payload = buildFizrukFullBackupPayload();
    expect(payload.data.fizruk_daily_log_v1).toBe(JSON.stringify([entry]));
    expect(payload.data.fizruk_programs_v1).toBe(JSON.stringify(programs));

    await applyFizrukFullBackupPayload(payload);
    expect(mockDualWriteFizrukState.mock.calls[0]?.[1]).toMatchObject({
      dailyLog: [entry],
      programs,
    });
  });

  it("applies backup data through the Fizruk dual-write pipeline", async () => {
    const payload = {
      kind: "fizruk-full-backup",
      schemaVersion: 1,
      data: {
        [WORKOUTS_STORAGE_KEY]: JSON.stringify([{ id: "w1" }]),
        [CUSTOM_EXERCISES_KEY]: JSON.stringify({
          items: [{ id: "custom1" }],
        }),
        [MEASUREMENTS_STORAGE_KEY]: JSON.stringify([
          { id: "m1", at: "2026-05-07T07:00:00.000Z" },
        ]),
        [TEMPLATES_STORAGE_KEY]: JSON.stringify([{ id: "tpl1" }]),
        [MONTHLY_PLAN_STORAGE_KEY]: JSON.stringify({
          reminderEnabled: false,
          reminderHour: 20,
          reminderMinute: 15,
          days: { "2026-05-07": { templateId: "tpl1" } },
        }),
        [SELECTED_TEMPLATE_STORAGE_KEY]: "tpl1",
      },
    };

    await applyFizrukFullBackupPayload(payload);

    expect(mockExtractWorkoutSnapshots).toHaveBeenCalledWith([{ id: "w1" }]);
    expect(mockExtractCustomExerciseSnapshots).toHaveBeenCalledWith([
      { id: "custom1" },
    ]);
    expect(mockExtractMeasurementSnapshots).toHaveBeenCalledWith([
      { id: "m1", at: "2026-05-07T07:00:00.000Z" },
    ]);
    expect(mockExtractWorkoutTemplateSnapshots).toHaveBeenCalledWith([
      { id: "tpl1" },
    ]);
    expect(mockExtractMonthlyPlanSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ reminderHour: 20 }),
    );
    expect(mockDualWriteFizrukState).toHaveBeenCalledTimes(1);
    expect(mockDualWriteFizrukState.mock.calls[0]?.[1]).toMatchObject({
      workouts: [{ id: "w1" }],
      customExercises: [{ id: "custom1" }],
      monthlyPlan: expect.objectContaining({ reminderHour: 20 }),
      workoutTemplates: [{ id: "tpl1" }],
    });
    expect(mockSafeWriteLS).toHaveBeenCalledWith(
      SELECTED_TEMPLATE_STORAGE_KEY,
      "tpl1",
    );
  });

  it.each([
    ["web envelope", serializeWorkoutsToStorage],
    ["mobile array", JSON.stringify],
  ] as const)(
    "restores workout and set details from a %s",
    async (_format, serialize) => {
      const set = {
        weightKg: 0,
        reps: 0,
        durationSec: 120,
        distanceM: 0,
        done: false,
        setType: "warmup",
      } as const;
      const workout: Workout = {
        id: "w-cardio",
        startedAt: "2026-05-07T07:00:00.000Z",
        endedAt: "2026-05-07T07:15:00.000Z",
        items: [
          {
            id: "i-walk",
            exerciseId: "walk",
            nameUk: "Ходьба",
            primaryGroup: "legs",
            musclesPrimary: [],
            musclesSecondary: [],
            type: "distance",
            measure: "distance_time",
            sets: [set],
          },
        ],
        groups: [],
        warmup: null,
        cooldown: null,
        note: "",
      };

      await applyFizrukFullBackupPayload({
        kind: "fizruk-full-backup",
        schemaVersion: 1,
        data: { [WORKOUTS_STORAGE_KEY]: serialize([workout]) },
      });

      expect(mockDualWriteFizrukState).toHaveBeenCalledTimes(1);
      expect(mockDualWriteFizrukState.mock.calls[0]?.[1]).toMatchObject({
        workouts: [
          {
            id: workout.id,
            items: [{ id: "i-walk", measure: "distance_time", sets: [set] }],
          },
        ],
      });
    },
  );

  it.each([
    ["web envelope", serializeCustomExercisesToStorage],
    ["mobile array", JSON.stringify],
    [
      "legacy items envelope",
      (items: FizrukData.RawExerciseDef[]) => JSON.stringify({ items }),
    ],
  ] as const)(
    "restores custom exercises from a %s",
    async (_format, serialize) => {
      const exercise: FizrukData.RawExerciseDef = {
        id: "custom-walk",
        name: { uk: "Ходьба" },
        primaryGroup: "legs",
        measure: "distance_time",
      };

      await applyFizrukFullBackupPayload({
        kind: "fizruk-full-backup",
        schemaVersion: 1,
        data: { [CUSTOM_EXERCISES_KEY]: serialize([exercise]) },
      });

      expect(mockDualWriteFizrukState.mock.calls[0]?.[1]).toMatchObject({
        customExercises: [exercise],
      });
    },
  );

  it.each(["context-unset", "user-id-missing", "sqlite-unavailable"])(
    "rejects a missing SQLite write (%s)",
    async (reason) => {
      mockDualWriteFizrukState.mockResolvedValueOnce({
        status: "skipped",
        reason,
      });

      await expect(
        applyFizrukFullBackupPayload({
          data: {
            [MEASUREMENTS_STORAGE_KEY]: JSON.stringify([
              { id: "m1", at: "2026-05-07T07:00:00.000Z" },
            ]),
            [SELECTED_TEMPLATE_STORAGE_KEY]: "tpl1",
          },
        }),
      ).rejects.toThrow("Не вдалося зберегти дані Фізрука.");

      expect(mockSafeWriteLS).not.toHaveBeenCalled();
    },
  );

  it("accepts empty SQLite work but reports a failed selected-template write", async () => {
    mockDualWriteFizrukState.mockResolvedValue({
      status: "skipped",
      reason: "no-ops",
    });
    const payload = { data: { [SELECTED_TEMPLATE_STORAGE_KEY]: "tpl1" } };
    await expect(
      applyFizrukFullBackupPayload(payload),
    ).resolves.toBeUndefined();

    mockSafeWriteLS.mockReturnValueOnce(false);
    await expect(applyFizrukFullBackupPayload(payload)).rejects.toThrow(
      "Не вдалося відновити вибраний шаблон Фізрука.",
    );
  });

  it("rejects malformed payloads and ignores invalid JSON slots", async () => {
    await expect(applyFizrukFullBackupPayload(null)).rejects.toThrow(
      "Невірний формат файлу",
    );
    await expect(applyFizrukFullBackupPayload({ data: null })).rejects.toThrow(
      "Невірний формат файлу",
    );

    await applyFizrukFullBackupPayload({
      data: {
        [WORKOUTS_STORAGE_KEY]: "not-json",
        [CUSTOM_EXERCISES_KEY]: JSON.stringify(42),
        [MEASUREMENTS_STORAGE_KEY]: "",
        [TEMPLATES_STORAGE_KEY]: JSON.stringify({ nope: true }),
        [MONTHLY_PLAN_STORAGE_KEY]: "not-json",
        [SELECTED_TEMPLATE_STORAGE_KEY]: 123,
      },
    });

    expect(mockDualWriteFizrukState.mock.calls.at(-1)?.[1]).toMatchObject({
      workouts: [],
      customExercises: [],
      measurements: [],
      monthlyPlan: null,
      workoutTemplates: [],
    });
    expect(mockSafeWriteLS).not.toHaveBeenCalledWith(
      SELECTED_TEMPLATE_STORAGE_KEY,
      expect.anything(),
    );
  });
});
