/**
 * Prefs бекапу не гублять улюблені, невідомі ключі й невідомі id техніки
 * (дзеркало web-тесту `nutritionBackup.prefsRoundTrip.test.ts`).
 */
const mockSaveNutritionPrefs = jest.fn();

jest.mock("../nutritionStore", () => ({
  loadActivePantryId: jest.fn(() => "home"),
  loadNutritionLog: jest.fn(() => ({})),
  loadNutritionPrefs: jest.fn(() => ({})),
  loadPantries: jest.fn(() => []),
  saveActivePantryId: jest.fn(),
  saveNutritionLog: jest.fn(),
  saveNutritionPrefs: (...a: unknown[]) => mockSaveNutritionPrefs(...a),
  savePantries: jest.fn(),
}));

import {
  applyNutritionBackupPayload,
  NUTRITION_BACKUP_KIND,
} from "../nutritionBackup";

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
  beforeEach(() => mockSaveNutritionPrefs.mockClear());

  it("round-trip зберігає улюблені, невідомий ключ, невідомий id техніки", () => {
    applyNutritionBackupPayload(
      payload({
        favoriteFoodIds: ["f1"],
        favoriteRecipeIds: ["r1"],
        futureKey: { a: 1 },
        kitchenEquipment: ["oven", "wok"],
        kitchenEquipmentCustom: ["Казан"],
      }),
    );
    const saved = mockSaveNutritionPrefs.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect(saved.favoriteFoodIds).toEqual(["f1"]);
    expect(saved.favoriteRecipeIds).toEqual(["r1"]);
    expect(saved.futureKey).toEqual({ a: 1 });
    expect(saved.kitchenEquipment).toEqual(["oven", "wok"]);
    expect(saved.kitchenEquipmentCustom).toEqual(["Казан"]);
  });

  it("сміттєві значення нормалізуються", () => {
    applyNutritionBackupPayload(
      payload({ servings: "x", reminderHour: 99, recipeMealType: "bogus" }),
    );
    const saved = mockSaveNutritionPrefs.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect(saved.servings).toBe(1);
    expect(saved.reminderHour).toBe(23);
    expect(saved.recipeMealType).toBe("any");
  });
});
