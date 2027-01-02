/**
 * Stage 13 PR #071 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md` — round-trip
 * integration test for the rewritten mobile hub backup.
 *
 * After Stage 8 PR #057{r,f,n,k}-tombstone the MMKV slots Routine /
 * Fizruk / Nutrition / Finyk used to live in are EMPTY. The previous
 * `hubBackup.ts` read/wrote MMKV directly, so:
 *
 *   1. Export returned an empty payload for every module.
 *   2. Import wrote to MMKV but module hooks read from SQLite — the
 *      data sat in MMKV forever (residualImport.ts uses a stale-1970
 *      LWW timestamp so SQLite always wins).
 *
 * This suite seeds each module's SQLite warm cache via the
 * `__setXxxSqliteCacheForTests` helpers, calls
 * `buildHubBackupPayload()` and asserts the payload carries the seeded
 * data. It then calls `applyHubBackupPayload()` and asserts the
 * module dual-write triggers were called with non-empty `next` slices
 * — proving the import path moves data into the SQLite pipeline
 * instead of dropping it on a now-tombstoned MMKV slot.
 */

const mockSafeReadLS = jest.fn();
const mockSafeReadStringLS = jest.fn();
const mockSafeWriteLS = jest.fn();

jest.mock("@/lib/storage", () => ({
  safeReadLS: (...args: unknown[]) => mockSafeReadLS(...args),
  safeReadStringLS: (...args: unknown[]) => mockSafeReadStringLS(...args),
  safeWriteLS: (...args: unknown[]) => mockSafeWriteLS(...args),
}));

const mockDualWriteNutritionState = jest.fn();
const mockNutritionRegistered = jest.fn();
jest.mock("@/modules/nutrition/lib/sqliteWriter", () => ({
  dualWriteNutritionState: (...args: unknown[]) =>
    mockDualWriteNutritionState(...args),
  isNutritionDualWriteRegistered: () => mockNutritionRegistered(),
}));

const mockRestoreRoutineSqliteState = jest.fn();
jest.mock("@/modules/routine/lib/sqliteWriter", () => ({
  restoreRoutineSqliteState: (...args: unknown[]) =>
    mockRestoreRoutineSqliteState(...args),
}));

const mockDualWriteFizrukState = jest.fn();
jest.mock("@/modules/fizruk/lib/sqliteWriter", () => ({
  dualWriteFizrukState: (...args: unknown[]) =>
    mockDualWriteFizrukState(...args),
}));

const mockDualWriteFinykState = jest.fn();
jest.mock("@/modules/finyk/lib/sqliteWriter", () => ({
  dualWriteFinykState: (...args: unknown[]) => mockDualWriteFinykState(...args),
}));

import { defaultRoutineState, type Habit } from "@sergeant/routine-domain";

import {
  __setRoutineSqliteStateCacheForTests,
  clearSqliteRoutineStateCache,
} from "@/modules/routine/lib/sqliteReader";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "@/modules/nutrition/lib/sqliteReader";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "@/modules/fizruk/lib/sqliteReader";

import {
  HUB_BACKUP_KIND,
  HUB_BACKUP_SCHEMA_VERSION,
  applyHubBackupPayload,
  buildHubBackupPayload,
  isHubBackupPayload,
} from "./hubBackup";

beforeEach(() => {
  mockSafeReadLS.mockReset().mockReturnValue(null);
  mockSafeReadStringLS.mockReset().mockReturnValue(null);
  mockSafeWriteLS.mockReset().mockReturnValue(true);
  mockDualWriteNutritionState.mockReset().mockResolvedValue({
    status: "applied",
    result: { applied: 1, errored: 0, skipped: 0 },
  });
  mockNutritionRegistered.mockReset().mockReturnValue(true);
  mockRestoreRoutineSqliteState.mockReset().mockResolvedValue(undefined);
  mockDualWriteFizrukState.mockReset().mockResolvedValue({
    status: "applied",
    result: { applied: 1, errored: 0, skipped: 0 },
  });
  mockDualWriteFinykState.mockReset().mockResolvedValue({
    status: "applied",
    result: { applied: 1, errored: 0, skipped: 0 },
  });
  clearSqliteRoutineStateCache();
  clearNutritionSqliteCache();
  __setNutritionSqliteCacheForTests({});
  clearFizrukSqliteCache();
});

describe("isHubBackupPayload", () => {
  it("приймає валідний корінь", () => {
    expect(
      isHubBackupPayload({
        kind: HUB_BACKUP_KIND,
        schemaVersion: HUB_BACKUP_SCHEMA_VERSION,
      }),
    ).toBe(true);
  });

  it("відхиляє сторонні обʼєкти", () => {
    expect(isHubBackupPayload(null)).toBe(false);
    expect(isHubBackupPayload({ kind: "other" })).toBe(false);
    expect(isHubBackupPayload({ kind: HUB_BACKUP_KIND })).toBe(false);
  });
});

describe("buildHubBackupPayload — reads from SQLite warm cache", () => {
  it("повертає payload з даними з warm cache, а не з порожнього MMKV", () => {
    const habit: Habit = {
      id: "h1",
      name: "Випити воду",
      emoji: "💧",
      recurrence: "daily",
      tagIds: [],
      categoryId: null,
      createdAt: "2026-05-01T00:00:00.000Z",
    };
    const baseState = defaultRoutineState();
    __setRoutineSqliteStateCacheForTests({
      habits: [habit],
      tags: baseState.tags,
      categories: baseState.categories,
      prefs: baseState.prefs,
      habitOrder: ["h1"],
      completionNotes: {},
    });

    __setNutritionSqliteCacheForTests({
      pantries: [
        {
          id: "p1",
          name: "Дім",
          text: "хліб",
          items: [{ name: "хліб", qty: 1, unit: "шт", notes: null }],
        },
      ],
      activePantryId: "p1",
    });

    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "w1",
          startedAt: "2026-05-01T08:00:00.000Z",
          endedAt: "2026-05-01T09:00:00.000Z",
          items: [],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
      ],
    });

    const payload = buildHubBackupPayload();

    expect(payload.kind).toBe(HUB_BACKUP_KIND);
    expect(payload.schemaVersion).toBe(HUB_BACKUP_SCHEMA_VERSION);

    // Routine — module-level helper emits the canonical sub-kind and
    // hands `loadRoutineState()`'s output as `data`.
    expect(payload.routine).toMatchObject({
      kind: "hub-routine-backup",
    });
    const routineData = (payload.routine as { data: { habits: Habit[] } }).data;
    expect(routineData.habits.map((h) => h.id)).toEqual(["h1"]);

    // Nutrition — module-level helper builds a `data` block from the
    // SQLite cache (pantries / activePantryId / prefs / log).
    expect(payload.nutrition).toMatchObject({ kind: "hub-nutrition-backup" });
    const nutritionData = (
      payload.nutrition as {
        data: { pantries: Array<{ id: string }>; activePantryId: string };
      }
    ).data;
    expect(nutritionData.pantries.map((p) => p.id)).toEqual(["p1"]);
    expect(nutritionData.activePantryId).toBe("p1");

    // Fizruk — module-level helper serialises each cache slice into the
    // legacy LS-string shape so the on-disk format stays cross-platform.
    expect(payload.fizruk).toMatchObject({ kind: "fizruk-full-backup" });
    const fizrukData = (
      payload.fizruk as { data: Record<string, string | null> }
    ).data;
    expect(fizrukData["fizruk_workouts_v1"]).toContain('"id":"w1"');

    // Finyk — read via `readFinykBackupFromCache()`, normalised through
    // the domain helper. The normalize step strips `version` from the
    // output, so assert structural fields the cache always emits.
    expect(payload.finyk).toEqual(
      expect.objectContaining({
        budgets: expect.any(Array),
        subscriptions: expect.any(Array),
      }),
    );

    // The mobile build path must NOT touch MMKV for any of the four
    // module slots — the LAST_MODULE meta slot is the only legitimate
    // direct read (covered by the trim assertion below).
    const directKeyReads = mockSafeReadLS.mock.calls.length;
    expect(directKeyReads).toBe(0);
  });
});

describe("applyHubBackupPayload — routes data into SQLite dual-write", () => {
  it("викликає дуал-врайт для кожного модуля", async () => {
    const habit: Habit = {
      id: "h2",
      name: "Прокинутись о 7",
      emoji: "⏰",
      recurrence: "daily",
      tagIds: [],
      categoryId: null,
      createdAt: "2026-05-01T00:00:00.000Z",
    };
    const baseState = defaultRoutineState();
    const routineState = {
      ...baseState,
      habits: [habit],
      habitOrder: ["h2"],
    };

    const payload = {
      kind: HUB_BACKUP_KIND,
      schemaVersion: HUB_BACKUP_SCHEMA_VERSION,
      exportedAt: "2026-05-10T00:00:00.000Z",
      finyk: {
        version: 2,
        budgets: [{ id: "b1", name: "Місяць", planned: 100 }],
      },
      fizruk: {
        kind: "fizruk-full-backup",
        schemaVersion: 1,
        exportedAt: "2026-05-10T00:00:00.000Z",
        data: {
          fizruk_workouts_v1: JSON.stringify([
            {
              id: "w1",
              startedAt: "2026-05-01T08:00:00.000Z",
              endedAt: null,
              items: [],
              groups: [],
              warmup: null,
              cooldown: null,
              note: "",
            },
          ]),
          fizruk_measurements_v1: null,
          fizruk_custom_exercises_v1: null,
          fizruk_workout_templates_v1: null,
          fizruk_monthly_plan_v1: null,
          fizruk_selected_template_id_v1: null,
        },
      },
      routine: {
        kind: "hub-routine-backup",
        schemaVersion: 3,
        exportedAt: "2026-05-10T00:00:00.000Z",
        data: routineState,
      },
      nutrition: {
        kind: "hub-nutrition-backup",
        schemaVersion: 1,
        exportedAt: "2026-05-10T00:00:00.000Z",
        data: {
          stateSchemaVersion: 1,
          pantries: [
            {
              id: "p2",
              name: "Робота",
              text: "",
              items: [],
            },
          ],
          activePantryId: "p2",
          prefs: {},
          log: {},
        },
      },
      hub: { lastModule: "routine" },
    };

    await applyHubBackupPayload(payload);

    expect(mockRestoreRoutineSqliteState).toHaveBeenCalledTimes(1);
    const [routineNext] = mockRestoreRoutineSqliteState.mock.calls[0]!;
    expect(routineNext.habits.map((h: { id: string }) => h.id)).toEqual(["h2"]);

    expect(mockDualWriteFizrukState).toHaveBeenCalledTimes(1);
    const [, fizrukNext] = mockDualWriteFizrukState.mock.calls[0]!;
    expect(fizrukNext.workouts.map((w: { id: string }) => w.id)).toEqual([
      "w1",
    ]);

    expect(mockDualWriteNutritionState).toHaveBeenCalledTimes(1);
    expect(mockDualWriteNutritionState.mock.calls[0]?.[1]).toMatchObject({
      pantries: [expect.objectContaining({ id: "p2" })],
      prefs: expect.objectContaining({ activePantryId: "p2" }),
    });

    expect(mockDualWriteFinykState).toHaveBeenCalledTimes(1);
    const [, finykNext] = mockDualWriteFinykState.mock.calls[0]!;
    expect(finykNext.budgets.map((b: { id: string }) => b.id)).toEqual(["b1"]);

    // Hub-meta lastModule is still a regular MMKV slot — the only
    // direct LS write the rewritten module retains.
    expect(mockSafeWriteLS).toHaveBeenCalledWith(
      expect.stringContaining("last"),
      "routine",
    );
  });

  it("битий рядок Фініка не валить імпорт: решта відновлена, звіт повернено", async () => {
    const res = await applyHubBackupPayload({
      kind: HUB_BACKUP_KIND,
      schemaVersion: HUB_BACKUP_SCHEMA_VERSION,
      exportedAt: "2026-05-10T00:00:00.000Z",
      finyk: {
        version: 3,
        budgets: [{ id: "b1", limit: null }],
        subscriptions: [{ id: "s1", name: "N", billingDay: "" }],
        manualExpenses: [
          { id: "m1", amount: null },
          { id: "m2", amount: "150,50" },
        ],
      },
    });
    expect(res.finyk?.dropped["manualExpenses"]).toBe(1);
    expect(mockDualWriteFinykState).toHaveBeenCalledTimes(1);
    const [, next] = mockDualWriteFinykState.mock.calls[0]!;
    expect(next.budgets.map((b: { id: string }) => b.id)).toEqual(["b1"]);
    expect(next.subscriptions.map((x: { id: string }) => x.id)).toEqual(["s1"]);
  });

  it("чекає на Фінік і повідомляє про збій, продовжуючи відновлення", async () => {
    const skipped = {
      status: "skipped",
      reason: "sqlite-unavailable",
    } as const;
    let completeWrite!: (outcome: typeof skipped) => void;
    const write = new Promise<typeof skipped>((resolve) => {
      completeWrite = resolve;
    });
    mockDualWriteFinykState.mockReturnValueOnce(write);

    const restore = applyHubBackupPayload({
      kind: HUB_BACKUP_KIND,
      schemaVersion: HUB_BACKUP_SCHEMA_VERSION,
      finyk: { version: 1, budgets: [{ id: "b1", limit: null }] },
      routine: { kind: "hub-routine-backup", data: defaultRoutineState() },
    });
    await Promise.resolve();
    expect(mockDualWriteFinykState).toHaveBeenCalledTimes(1);
    expect(mockRestoreRoutineSqliteState).not.toHaveBeenCalled();

    completeWrite(skipped);
    await expect(restore).resolves.toMatchObject({
      finykFailed: true,
      finyk: expect.any(Object),
    });
    expect(mockRestoreRoutineSqliteState).toHaveBeenCalledTimes(1);
  });

  it("відхиляє друге відновлення й експорт до завершення локального запису", async () => {
    const applied = {
      status: "applied",
      result: { applied: 1, errored: 0, skipped: 0 },
    } as const;
    let completeWrite!: (outcome: typeof applied) => void;
    const write = new Promise<typeof applied>((resolve) => {
      completeWrite = resolve;
    });
    mockDualWriteFinykState.mockReturnValueOnce(write);
    const payload = {
      kind: HUB_BACKUP_KIND,
      schemaVersion: HUB_BACKUP_SCHEMA_VERSION,
      finyk: { version: 1, budgets: [{ id: "b1", limit: null }] },
    };

    const firstRestore = applyHubBackupPayload(payload);
    try {
      await expect(applyHubBackupPayload(payload)).rejects.toThrow(
        "Відновлення резервної копії ще триває.",
      );
      expect(() => buildHubBackupPayload()).toThrow(
        "Відновлення резервної копії ще триває.",
      );
      expect(mockDualWriteFinykState).toHaveBeenCalledTimes(1);
    } finally {
      completeWrite(applied);
      await firstRestore;
    }

    await expect(applyHubBackupPayload(payload)).resolves.not.toHaveProperty(
      "finykFailed",
    );
    expect(mockDualWriteFinykState).toHaveBeenCalledTimes(2);
  });

  it("повертає помилку Фізрука й застосовує інші секції", async () => {
    mockDualWriteFizrukState.mockResolvedValueOnce({
      status: "applied",
      result: { applied: 0, errored: 1, skipped: 0 },
    });

    const result = await applyHubBackupPayload({
      kind: HUB_BACKUP_KIND,
      schemaVersion: HUB_BACKUP_SCHEMA_VERSION,
      fizruk: {
        kind: "fizruk-full-backup",
        data: {
          fizruk_measurements_v1: JSON.stringify([
            { id: "m1", at: "2026-05-07T07:00:00.000Z" },
          ]),
        },
      },
      nutrition: {
        kind: "hub-nutrition-backup",
        schemaVersion: 1,
        data: {
          pantries: [{ id: "p2", name: "Робота", text: "", items: [] }],
          activePantryId: "p2",
          prefs: {},
          log: {},
        },
      },
      hub: { lastModule: "routine" },
    });

    expect(result).toEqual({ fizrukFailed: true });
    expect(mockDualWriteNutritionState).toHaveBeenCalled();
    expect(mockSafeWriteLS).toHaveBeenCalledWith(
      expect.stringContaining("last"),
      "routine",
    );
  });

  it("чекає на запис Їжі й повертає помилку після відмови SQLite", async () => {
    const skipped = {
      status: "skipped",
      reason: "sqlite-unavailable",
    } as const;
    let completeWrite!: (outcome: typeof skipped) => void;
    const write = new Promise<typeof skipped>((resolve) => {
      completeWrite = resolve;
    });
    mockDualWriteNutritionState.mockReturnValueOnce(write);

    const restore = applyHubBackupPayload({
      kind: HUB_BACKUP_KIND,
      schemaVersion: HUB_BACKUP_SCHEMA_VERSION,
      nutrition: {
        kind: "hub-nutrition-backup",
        schemaVersion: 1,
        data: {
          pantries: [{ id: "p2", name: "Робота", text: "", items: [] }],
          activePantryId: "p2",
        },
      },
      hub: { lastModule: "routine" },
    });
    await Promise.resolve();
    expect(mockDualWriteNutritionState).toHaveBeenCalledTimes(1);
    expect(mockSafeWriteLS).not.toHaveBeenCalled();

    completeWrite(skipped);
    await expect(restore).resolves.toEqual({ nutritionFailed: true });
    expect(mockSafeWriteLS).toHaveBeenCalledWith(
      expect.stringContaining("last"),
      "routine",
    );
  });

  it("відхиляє пошкоджений зріз Рутини до запису", async () => {
    const result = await applyHubBackupPayload({
      kind: HUB_BACKUP_KIND,
      schemaVersion: HUB_BACKUP_SCHEMA_VERSION,
      routine: { kind: "hub-routine-backup", data: [] },
    });
    expect(result).toEqual({ routineFailed: true });
    expect(mockRestoreRoutineSqliteState).not.toHaveBeenCalled();
  });

  it("чекає на локальний запис Рутини й повідомляє про його збій", async () => {
    let failWrite!: (error: Error) => void;
    const write = new Promise<void>((_resolve, reject) => {
      failWrite = reject;
    });
    mockRestoreRoutineSqliteState.mockReturnValueOnce(write);

    const restore = applyHubBackupPayload({
      kind: HUB_BACKUP_KIND,
      schemaVersion: HUB_BACKUP_SCHEMA_VERSION,
      routine: { kind: "hub-routine-backup", data: defaultRoutineState() },
      hub: { lastModule: "routine" },
    });
    await Promise.resolve();
    expect(mockRestoreRoutineSqliteState).toHaveBeenCalledTimes(1);
    expect(mockSafeWriteLS).not.toHaveBeenCalled();

    failWrite(new Error("SQLite restore failed"));
    await expect(restore).resolves.toEqual({ routineFailed: true });
    expect(mockSafeWriteLS).toHaveBeenCalledWith(
      expect.stringContaining("last"),
      "routine",
    );
  });

  it("кидає помилку для невалідного payload", async () => {
    await expect(applyHubBackupPayload({})).rejects.toThrow(
      "Некоректний файл резервної копії Hub.",
    );
    await expect(applyHubBackupPayload(null)).rejects.toThrow();
  });
});
