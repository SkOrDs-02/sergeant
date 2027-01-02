const mockApplyNutritionDualWriteOps = jest.fn();
const mockSafeReadLS = jest.fn();
const mockSafeReadStringLS = jest.fn();
const mockSafeRemoveLS = jest.fn();

jest.mock("../sqliteWriter/adapter", () => ({
  applyNutritionDualWriteOps: (...args: unknown[]) =>
    mockApplyNutritionDualWriteOps(...args),
}));

jest.mock("@/lib/storage", () => ({
  safeReadLS: (...args: unknown[]) => mockSafeReadLS(...args),
  safeReadStringLS: (...args: unknown[]) => mockSafeReadStringLS(...args),
  safeRemoveLS: (...args: unknown[]) => mockSafeRemoveLS(...args),
}));

import {
  NUTRITION_ACTIVE_PANTRY_KEY,
  NUTRITION_LOG_KEY,
  NUTRITION_PANTRIES_KEY,
  NUTRITION_PREFS_KEY,
  SHOPPING_LIST_KEY,
  WATER_LOG_KEY,
} from "@sergeant/nutrition-domain";
import { STORAGE_KEYS } from "@sergeant/shared";
import Database from "better-sqlite3";

import { migrateNutrition, type SqliteMigrationClient } from "../clientMigrate";
import { __testing, importNutritionResidualFromMmkv } from "../residualImport";

const allKeys = [
  NUTRITION_LOG_KEY,
  NUTRITION_PANTRIES_KEY,
  NUTRITION_ACTIVE_PANTRY_KEY,
  NUTRITION_PREFS_KEY,
  WATER_LOG_KEY,
  SHOPPING_LIST_KEY,
  STORAGE_KEYS.NUTRITION_SAVED_RECIPES,
];

describe("importNutritionResidualFromMmkv", () => {
  beforeEach(() => {
    mockApplyNutritionDualWriteOps.mockReset();
    mockSafeReadLS.mockReset();
    mockSafeReadStringLS.mockReset();
    mockSafeRemoveLS.mockReset();
  });

  it("no-ops when all legacy MMKV keys are absent", async () => {
    mockSafeReadLS.mockReturnValue(null);
    mockSafeReadStringLS.mockReturnValue(null);

    await expect(
      importNutritionResidualFromMmkv({} as never, "user-1"),
    ).resolves.toEqual({ imported: false, cleaned: false });

    expect(mockApplyNutritionDualWriteOps).not.toHaveBeenCalled();
    expect(mockSafeRemoveLS).not.toHaveBeenCalled();
  });

  it("imports readable legacy blobs with a stale timestamp and cleans keys", async () => {
    const mmkv = new Map<string, unknown>([
      [
        NUTRITION_LOG_KEY,
        {
          "2026-05-04": {
            meals: [
              {
                id: "meal-1",
                time: "08:00",
                mealType: "breakfast",
                name: "Омлет",
                label: "Омлет",
                macros: { kcal: 320, protein_g: 22 },
                source: "manual",
                macroSource: "manual",
                amount_g: 180,
                foodId: "food-1",
                demo: true,
              },
            ],
          },
        },
      ],
      [
        NUTRITION_PANTRIES_KEY,
        [
          {
            id: "pantry-1",
            name: "Дім",
            text: "",
            items: [{ name: "Рис", qty: 1, unit: "кг", notes: "басматі" }],
          },
        ],
      ],
      [NUTRITION_PREFS_KEY, { waterGoalMl: 2200 }],
      [WATER_LOG_KEY, { "2026-05-04": 500 }],
      [
        SHOPPING_LIST_KEY,
        {
          categories: [
            { name: "Овочі", items: [{ id: "i1", name: "Огірки" }] },
          ],
        },
      ],
      [
        STORAGE_KEYS.NUTRITION_SAVED_RECIPES,
        {
          recipes: [
            {
              id: "recipe-1",
              title: "Салат",
              ingredients: ["огірки"],
              steps: ["нарізати"],
              macros: { kcal: 120 },
              createdAt: 10,
              updatedAt: 20,
            },
          ],
        },
      ],
    ]);
    mockSafeReadLS.mockImplementation((key: string) => mmkv.get(key) ?? null);
    mockSafeReadStringLS.mockImplementation((key: string) =>
      key === NUTRITION_ACTIVE_PANTRY_KEY ? "pantry-1" : null,
    );
    mockApplyNutritionDualWriteOps.mockResolvedValue({
      applied: 1,
      errored: 0,
      skipped: 0,
    });

    const client = { all: jest.fn() };
    await expect(
      importNutritionResidualFromMmkv(client as never, "user-1"),
    ).resolves.toEqual({ imported: true, cleaned: true });

    const [appliedClient, ops, options] =
      mockApplyNutritionDualWriteOps.mock.calls[0]!;
    expect(appliedClient).toBe(client);
    expect(ops).toEqual(expect.any(Array));
    expect(ops.length).toBeGreaterThan(0);
    expect(options).toMatchObject({
      userId: "user-1",
      clientTs: __testing.STALE_TIMESTAMP,
    });
    expect(mockSafeRemoveLS.mock.calls.map(([key]) => key)).toEqual(allKeys);
  });

  it("retains legacy keys when SQLite apply fails", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    mockSafeReadLS.mockImplementation((key: string) =>
      key === WATER_LOG_KEY ? { "2026-05-04": 250 } : null,
    );
    mockSafeReadStringLS.mockReturnValue(null);
    mockApplyNutritionDualWriteOps.mockRejectedValue(new Error("disk full"));

    await expect(
      importNutritionResidualFromMmkv({} as never, "user-1"),
    ).resolves.toEqual({ imported: false, cleaned: false });

    expect(mockSafeRemoveLS).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      "[nutrition.residualImport] apply failed; MMKV keys retained",
      "disk full",
    );
    warn.mockRestore();
  });

  it.each([0, 1])(
    "retains all legacy keys and retries after an SQLite write failure with %i applied ops",
    async (applied) => {
      const waterLog = { "2026-05-04": 250, "2026-05-05": 450 };
      mockSafeReadLS.mockImplementation((key: string) =>
        key === WATER_LOG_KEY ? waterLog : null,
      );
      mockSafeReadStringLS.mockReturnValue(null);
      mockApplyNutritionDualWriteOps
        .mockResolvedValueOnce({ applied, errored: 2 - applied, skipped: 0 })
        .mockResolvedValueOnce({ applied: 2, errored: 0, skipped: 0 });

      const client = {} as never;
      await expect(
        importNutritionResidualFromMmkv(client, "user-1"),
      ).resolves.toEqual({ imported: applied > 0, cleaned: false });
      expect(mockSafeRemoveLS).not.toHaveBeenCalled();

      await expect(
        importNutritionResidualFromMmkv(client, "user-1"),
      ).resolves.toEqual({ imported: true, cleaned: true });
      const [first, retry] = mockApplyNutritionDualWriteOps.mock.calls;
      expect(first?.[1]).toHaveLength(2);
      expect(retry).toEqual(first);
      expect(mockSafeRemoveLS.mock.calls.map(([key]) => key)).toEqual(allKeys);
    },
  );

  it("recovers an interrupted water-log import and preserves a newer SQLite row", async () => {
    const { applyNutritionDualWriteOps } = jest.requireActual<
      typeof import("../sqliteWriter/adapter")
    >("../sqliteWriter/adapter");
    mockApplyNutritionDualWriteOps.mockImplementation((client, ops, options) =>
      applyNutritionDualWriteOps(client, ops, { ...options, logger: () => {} }),
    );
    const legacy = new Map([
      [WATER_LOG_KEY, { "2026-05-04": 250, "2026-05-05": 450 }],
    ]);
    mockSafeReadLS.mockImplementation((key: string) => legacy.get(key) ?? null);
    mockSafeReadStringLS.mockReturnValue(null);
    mockSafeRemoveLS.mockImplementation(
      (key: string) => void legacy.delete(key),
    );

    const db = new Database(":memory:");
    const client: SqliteMigrationClient = {
      exec: (sql) => void db.exec(sql),
      run: (sql, params) => void db.prepare(sql).run(...(params ?? [])),
      all: <R extends Record<string, unknown>>(
        sql: string,
        params?: readonly unknown[],
      ) => db.prepare<unknown[], R>(sql).all(...(params ?? [])),
    };
    try {
      await migrateNutrition(client);
      db.exec(`
        CREATE TRIGGER reject_one_date BEFORE INSERT ON nutrition_water_log
        WHEN NEW.date_key = '2026-05-05'
        BEGIN
          SELECT RAISE(ABORT, 'SQLite write interrupted');
        END;
      `);
      const rows = db.prepare(
        "SELECT date_key, volume_ml FROM nutrition_water_log ORDER BY date_key",
      );

      await expect(
        importNutritionResidualFromMmkv(client, "user-1"),
      ).resolves.toEqual({
        imported: true,
        cleaned: false,
      });
      expect(rows.all()).toEqual([{ date_key: "2026-05-04", volume_ml: 250 }]);
      expect(legacy.has(WATER_LOG_KEY)).toBe(true);

      db.exec(`
        DROP TRIGGER reject_one_date;
        UPDATE nutrition_water_log
           SET volume_ml = 900, updated_at = '2026-05-06T10:00:00.000Z'
         WHERE date_key = '2026-05-04';
      `);
      await expect(
        importNutritionResidualFromMmkv(client, "user-1"),
      ).resolves.toEqual({
        imported: true,
        cleaned: true,
      });
      expect(rows.all()).toEqual([
        { date_key: "2026-05-04", volume_ml: 900 },
        { date_key: "2026-05-05", volume_ml: 450 },
      ]);
      expect(legacy.has(WATER_LOG_KEY)).toBe(false);
    } finally {
      db.close();
    }
  });

  it("normalizes internal snapshot extractors defensively", () => {
    expect(
      __testing.extractMealSnapshots({
        "2026-05-04": {
          meals: [
            {
              id: "m1",
              name: "Meal",
              time: 123,
              mealType: undefined,
              macros: null,
            } as never,
            null as never,
          ],
        },
      }),
    ).toEqual([
      expect.objectContaining({
        id: "m1",
        dateKey: "2026-05-04",
        time: "",
        mealType: "snack",
        source: "manual",
        amountG: null,
      }),
    ]);

    expect(
      __testing.extractPantrySnapshots([
        {
          id: "p1",
          name: "Pantry",
          text: "",
          items: [{ name: "Rice", qty: "2" as never, unit: null, notes: null }],
        },
      ]),
    ).toEqual([
      expect.objectContaining({
        id: "p1",
        items: [
          expect.objectContaining({
            id: "p1::0::Rice",
            qty: null,
          }),
        ],
      }),
    ]);

    expect(__testing.extractRecipesFromMmkvBlob({ nope: [] })).toEqual([]);
    expect(
      __testing.extractRecipeSnapshots(
        __testing.extractRecipesFromMmkvBlob([
          { id: "r1", title: "Recipe", createdAt: 1, updatedAt: 2 },
        ]),
      ),
    ).toEqual([
      expect.objectContaining({
        id: "r1",
        title: "Recipe",
        dataJson: expect.stringContaining("Recipe"),
      }),
    ]);
  });
});
