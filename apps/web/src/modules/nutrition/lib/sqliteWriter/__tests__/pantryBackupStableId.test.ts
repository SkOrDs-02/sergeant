// Status: Active

import { expect, it, vi } from "vitest";
import {
  applyNutritionBackupPayload,
  buildNutritionBackupPayload,
} from "../../../domain/nutritionBackup.js";
import { extractPantrySnapshots } from "../../nutritionStorage.js";
import {
  clearNutritionSqliteCache,
  refreshNutritionSqliteState,
} from "../../sqliteReader.js";
import {
  __clearNutritionDualWriteContextForTests,
  dualWriteNutritionState,
  nutritionDualWriteIdle,
  registerNutritionDualWriteContext,
  type NutritionDualWriteState,
} from "../index.js";
import { createTestSqlite } from "./testSqlite.js";

vi.mock("../../../../../core/syncEngine/enqueueOutboxUpsert.js", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));

it.each(["same-device", "legacy", "fresh-device"] as const)(
  "відновлення (%s) зберігає сталий id позиції комори",
  async (scenario) => {
    const handle = await createTestSqlite();
    const userId = "user-1";
    const itemId = "stable-milk";
    const empty: NutritionDualWriteState = {
      meals: [],
      pantries: [],
      prefs: null,
      recipes: [],
      waterLog: {},
      shoppingList: null,
      pantryEvents: [],
    };
    let tick = 0;
    registerNutritionDualWriteContext({
      getUserId: () => userId,
      getMigrationClient: async () => handle.client,
      getNow: () => new Date(Date.UTC(2026, 4, 1, 10, 0, tick++)).toISOString(),
      logger: () => {},
    });

    try {
      await dualWriteNutritionState(empty, {
        ...empty,
        pantries: extractPantrySnapshots([
          {
            id: "home",
            name: "Холодильник",
            text: "",
            items: [
              { id: itemId, name: "Молоко", qty: 500, unit: "мл", notes: null },
            ],
          },
        ]),
      });
      await refreshNutritionSqliteState(handle.client, userId);

      const backup = buildNutritionBackupPayload();
      const item = backup.data.pantries[0]?.items[0];
      expect(item?.id).toBe(itemId);
      if (scenario === "legacy" && item) delete item.id;
      if (scenario === "fresh-device") {
        await handle.client.run(
          "DELETE FROM nutrition_pantry_items WHERE id = ?",
          [itemId],
        );
        await refreshNutritionSqliteState(handle.client, userId);
      }
      await applyNutritionBackupPayload(
        JSON.parse(JSON.stringify(backup)),
        "replace",
      );
      await nutritionDualWriteIdle();

      const live = await handle.client.all<{ id: string; qty: number }>(
        "SELECT id, qty FROM nutrition_pantry_items WHERE deleted_at IS NULL",
      );
      expect(live).toEqual([{ id: itemId, qty: 500 }]);
    } finally {
      await nutritionDualWriteIdle();
      __clearNutritionDualWriteContextForTests();
      clearNutritionSqliteCache();
      handle.close();
    }
  },
);
