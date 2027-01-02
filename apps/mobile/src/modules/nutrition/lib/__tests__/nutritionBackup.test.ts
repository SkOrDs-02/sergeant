/**
 * Prefs бекапу не гублять улюблені, невідомі ключі й невідомі id техніки
 * (дзеркало web-тесту `nutritionBackup.prefsRoundTrip.test.ts`).
 */
const mockDualWriteNutritionState = jest.fn();

jest.mock("../nutritionStore", () => ({
  loadActivePantryId: jest.fn(() => "home"),
  loadNutritionLog: jest.fn(() => ({})),
  loadNutritionPrefs: jest.fn(() => ({})),
  loadPantries: jest.fn(() => []),
}));

jest.mock("../sqliteWriter", () => ({
  isNutritionDualWriteRegistered: () => true,
  dualWriteNutritionState: (...args: unknown[]) =>
    mockDualWriteNutritionState(...args),
}));

import {
  applyNutritionBackupPayload,
  buildNutritionBackupPayload,
  NUTRITION_BACKUP_KIND,
} from "../nutritionBackup";
import { loadPantries } from "../nutritionStore";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../sqliteReader";
import type { NutritionDualWriteState } from "../sqliteWriter/diff";

beforeEach(() => {
  __setNutritionSqliteCacheForTests({});
  mockDualWriteNutritionState.mockReset().mockResolvedValue({
    status: "applied",
    result: { applied: 1, errored: 0, skipped: 0 },
  });
});

afterEach(() => clearNutritionSqliteCache());

function restoredState(): NutritionDualWriteState {
  expect(mockDualWriteNutritionState).toHaveBeenCalledTimes(1);
  return mockDualWriteNutritionState.mock
    .calls[0]?.[1] as NutritionDualWriteState;
}

function restoredPrefs(): Record<string, unknown> {
  return JSON.parse(restoredState().prefs?.prefsJson ?? "{}");
}

function restoredPantries(state: NutritionDualWriteState) {
  return state.pantries.map((pantry) => ({
    ...pantry,
    items: pantry.items.map((item) => ({
      ...item,
      sources: item.sources ? JSON.parse(item.sources) : null,
    })),
  }));
}

const pantryItem = {
  id: "pi_yogurt",
  name: "Йогурт",
  qty: 300,
  unit: "г",
  notes: null,
  sources: [
    {
      addedAt: "2026-12-15",
      name: "Йогурт 150 г",
      qty: 300,
      unit: "г",
      packCount: 2,
      packGrams: 150,
      originalQty: 450,
    },
  ],
};
const pantry = {
  id: "fridge",
  name: "Холодильник",
  text: "",
  items: [pantryItem],
};

function payload(prefs: unknown) {
  return {
    kind: NUTRITION_BACKUP_KIND,
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    data: {
      stateSchemaVersion: 1,
      pantries: [],
      activePantryId: "home",
      prefs,
    },
  };
}

describe("mobile nutrition backup prefs", () => {
  it("round-trip зберігає улюблені, невідомий ключ, невідомий id техніки", async () => {
    await applyNutritionBackupPayload(
      payload({
        favoriteFoodIds: ["f1"],
        favoriteRecipeIds: ["r1"],
        futureKey: { a: 1 },
        kitchenEquipment: ["oven", "wok"],
        kitchenEquipmentCustom: ["Казан"],
      }),
    );
    const saved = restoredPrefs();
    expect(saved.favoriteFoodIds).toEqual(["f1"]);
    expect(saved.favoriteRecipeIds).toEqual(["r1"]);
    expect(saved.futureKey).toEqual({ a: 1 });
    expect(saved.kitchenEquipment).toEqual(["oven", "wok"]);
    expect(saved.kitchenEquipmentCustom).toEqual(["Казан"]);
  });

  it("сміттєві значення нормалізуються", async () => {
    await applyNutritionBackupPayload(
      payload({ servings: "x", reminderHour: 99, recipeMealType: "bogus" }),
    );
    const saved = restoredPrefs();
    expect(saved.servings).toBe(1);
    expect(saved.reminderHour).toBe(23);
    expect(saved.recipeMealType).toBe("any");
  });
});

describe("mobile nutrition backup pantry", () => {
  afterEach(() => {
    jest.mocked(loadPantries).mockReturnValue([]);
  });

  it("keeps the row id and purchase details through export and restore", async () => {
    jest.mocked(loadPantries).mockReturnValue([pantry]);

    const backup = JSON.parse(JSON.stringify(buildNutritionBackupPayload()));

    expect(backup.data.pantries).toEqual([pantry]);
    await applyNutritionBackupPayload(backup);
    const next = restoredState();
    expect(restoredPantries(next)).toEqual([pantry]);
    expect(next.prefs?.activePantryId).toBe("home");
  });

  it("accepts purchase details from a v2 file alongside an older row without them", async () => {
    const backup = payload({});
    const legacyItem = { name: "Яйця", qty: 4, unit: "шт", notes: null };

    await applyNutritionBackupPayload({
      ...backup,
      schemaVersion: 2,
      data: {
        ...backup.data,
        activePantryId: "fridge",
        pantries: [{ ...pantry, items: [pantryItem, legacyItem] }],
      },
    });

    const next = restoredState();
    expect(restoredPantries(next)).toMatchObject([
      {
        ...pantry,
        items: [pantryItem, { ...legacyItem, sources: null }],
      },
    ]);
    expect(next.prefs?.activePantryId).toBe("fridge");
  });

  it("restores legacy sources without dates or packaging details", async () => {
    const backup = payload({});
    const sources = [
      { name: " Йогурт ", qty: 150, unit: " г " },
      { name: "Йогурт", qty: 150, unit: "г", addedAt: null, packCount: null },
    ];

    await applyNutritionBackupPayload({
      ...backup,
      data: {
        ...backup.data,
        pantries: [{ ...pantry, items: [{ ...pantryItem, sources }] }],
      },
    });

    expect(restoredPantries(restoredState())).toEqual([
      {
        ...pantry,
        items: [
          {
            ...pantryItem,
            sources: [
              { name: "Йогурт", qty: 150, unit: "г", addedAt: null },
              sources[1],
            ],
          },
        ],
      },
    ]);
  });

  it.each([
    { name: "Йогурт", qty: -150, unit: "г" },
    { name: "Йогурт", qty: 150, unit: "г", originalQty: "450" },
  ])(
    "restores the item total without a partial history when a purchase is invalid (%j)",
    async (invalid) => {
      const backup = payload({});
      const { sources, ...item } = pantryItem;
      const partlyCorrupt = {
        ...item,
        sources: [...sources, invalid],
      };

      await applyNutritionBackupPayload({
        ...backup,
        data: {
          ...backup.data,
          pantries: [{ ...pantry, items: [partlyCorrupt] }],
        },
      });

      expect(restoredPantries(restoredState())).toEqual([
        { ...pantry, items: [{ ...item, sources: null }] },
      ]);
    },
  );
});
