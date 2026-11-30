/**
 * Prefs бекапу: round-trip без втрат (шосте рев'ю). Явний список полів губив
 * `favoriteFoodIds` / `favoriteRecipeIds`, невідомі ключі й невідомі id
 * техніки, а зникнення ключів перетворювало синк-патч на повну заміну.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const triggerSpy = vi.fn();

vi.mock("../lib/sqliteWriter/index", async () => {
  const actual = await vi.importActual<
    typeof import("../lib/sqliteWriter/index")
  >("../lib/sqliteWriter/index");
  return {
    ...actual,
    triggerNutritionDualWrite: (...args: unknown[]) => triggerSpy(...args),
    isNutritionDualWriteRegistered: () => true,
    getNutritionDualWriteUserId: () => "user-1",
  };
});

import {
  __setNutritionSqliteCacheForTests,
  getCachedNutritionSqliteState,
} from "../lib/sqliteReader";
import { computePrefsPatch } from "../lib/sqliteWriter/diff.prefsPatch";
import type { NutritionDualWriteState } from "../lib/sqliteWriter/diff";
import {
  applyNutritionBackupPayload,
  buildNutritionBackupPayload,
  NUTRITION_BACKUP_KIND,
} from "./nutritionBackup";

function payload(prefs: unknown) {
  return {
    kind: NUTRITION_BACKUP_KIND,
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    data: {
      stateSchemaVersion: 1,
      pantries: [],
      activePantryId: "home",
      prefs,
    },
  };
}

function lastPersistedPrefs(): Record<string, unknown> {
  const rows = triggerSpy.mock.calls
    .map((c) => (c[1] as NutritionDualWriteState | undefined)?.prefs)
    .filter((p) => p != null)
    .map((p) => JSON.parse(p.prefsJson) as Record<string, unknown>);
  return rows.at(-1) as Record<string, unknown>;
}

const SAMPLE = {
  favoriteFoodIds: ["f1", "f2"],
  favoriteRecipeIds: ["r1"],
  futureKey: { nested: [1, 2] },
  kitchenEquipment: ["oven", "wok"],
  kitchenEquipmentCustom: ["Казан"],
  dailyTargetKcal: 2100,
};

beforeEach(() => {
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
    clear: () => undefined,
  } as unknown as Storage;
  triggerSpy.mockReset();
});

describe("nutrition backup prefs: round-trip", () => {
  it("зберігає улюблені, невідомий ключ, невідомий id техніки і свої прилади", () => {
    void applyNutritionBackupPayload(payload(SAMPLE));
    const p = lastPersistedPrefs();
    expect(p["favoriteFoodIds"]).toEqual(["f1", "f2"]);
    expect(p["favoriteRecipeIds"]).toEqual(["r1"]);
    expect(p["futureKey"]).toEqual({ nested: [1, 2] });
    expect(p["kitchenEquipment"]).toEqual(["oven", "wok"]);
    expect(p["kitchenEquipmentCustom"]).toEqual(["Казан"]);
  });

  it("експорт → імпорт: другий прохід нічого не змінює", () => {
    void applyNutritionBackupPayload(payload(SAMPLE));
    const first = lastPersistedPrefs();
    triggerSpy.mockReset();
    void applyNutritionBackupPayload(payload(first));
    expect(lastPersistedPrefs()).toEqual(first);
  });

  it("експорт читає ті самі ключі з кешу", () => {
    const before = getCachedNutritionSqliteState();
    __setNutritionSqliteCacheForTests({
      ...before,
      prefs: SAMPLE as never,
    });
    try {
      const prefs = buildNutritionBackupPayload().data
        .prefs as unknown as Record<string, unknown>;
      expect(prefs["favoriteFoodIds"]).toEqual(["f1", "f2"]);
      expect(prefs["favoriteRecipeIds"]).toEqual(["r1"]);
      expect(prefs["futureKey"]).toEqual({ nested: [1, 2] });
      expect(prefs["kitchenEquipment"]).toEqual(["oven", "wok"]);
    } finally {
      __setNutritionSqliteCacheForTests(before);
    }
  });

  it("сміттєві значення нормалізуються, а не копіюються", () => {
    void applyNutritionBackupPayload(
      payload({
        favoriteFoodIds: ["a", 5, "", "a"],
        servings: "x",
        reminderHour: 99,
        dailyTargetKcal: -5,
        recipeMealType: "bogus",
        kitchenEquipment: ["oven", 7, "bad id"],
      }),
    );
    const p = lastPersistedPrefs();
    expect(p["favoriteFoodIds"]).toEqual(["a"]);
    expect(p["servings"]).toBe(1);
    expect(p["reminderHour"]).toBe(23);
    expect(p["dailyTargetKcal"]).toBeNull();
    expect(p["recipeMealType"]).toBe("any");
    expect(p["kitchenEquipment"]).toEqual(["oven"]);
  });

  it("replace: бекап без локального ключа дає повну заміну, не патч", () => {
    const local = JSON.stringify({ ...SAMPLE });
    const restored = JSON.stringify({ dailyTargetKcal: 1800 });
    expect(
      computePrefsPatch(
        { prefsJson: local, activePantryId: "home" },
        { prefsJson: restored, activePantryId: "home" },
      ),
    ).toBeUndefined();
  });
});
