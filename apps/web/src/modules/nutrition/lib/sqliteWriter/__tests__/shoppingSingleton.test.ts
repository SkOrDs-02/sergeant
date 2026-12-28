// Status: Active
import type { ShoppingList } from "@sergeant/nutrition-domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../../core/syncEngine/enqueueOutboxUpsert.js", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));

import { enqueueOutboxUpsert } from "../../../../../core/syncEngine/enqueueOutboxUpsert.js";
import { persistNutritionShoppingList } from "../../nutritionStorage.js";
import {
  clearNutritionSqliteCache,
  refreshNutritionSqliteState,
} from "../../sqliteReader.js";
import {
  hasPendingNutritionDualWrites,
  nutritionDualWriteIdle,
  registerNutritionDualWriteContext,
  triggerNutritionDualWrite,
  type NutritionDualWriteState,
} from "../index.js";
import { createTestSqlite, type TestSqliteHandle } from "./testSqlite.js";

const userId = "user-shopping-test";
const localList: ShoppingList = {
  categories: [
    {
      name: "Інше",
      items: [
        { id: "rice", name: "Рис", quantity: "200 г", note: "", checked: true },
      ],
    },
  ],
};
const emptyList: ShoppingList = { categories: [] };
const emptyState: NutritionDualWriteState = {
  meals: [],
  pantries: [],
  prefs: null,
  recipes: [],
  waterLog: {},
  shoppingList: null,
};

let handle: TestSqliteHandle;
let unregister: () => void;
let clientTs: string;

async function installShoppingSnapshot(list: ShoppingList, updatedAt: string) {
  await handle.client.run(
    `INSERT INTO nutrition_shopping_list (user_id, data_json, updated_at)
     VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE
     SET data_json = excluded.data_json, updated_at = excluded.updated_at`,
    [userId, JSON.stringify(list), updatedAt],
  );
  await refreshNutritionSqliteState(handle.client, userId);
}

async function readShoppingSnapshot(): Promise<unknown> {
  const rows = await handle.client.all<{ data_json: string }>(
    "SELECT data_json FROM nutrition_shopping_list WHERE user_id = ?",
    [userId],
  );
  return JSON.parse(rows[0]?.data_json ?? "null") as unknown;
}

describe("shopping singleton queue", () => {
  beforeEach(async () => {
    handle = await createTestSqlite();
    clientTs = "2026-12-21T10:00:00.000Z";
    unregister = registerNutritionDualWriteContext({
      getUserId: () => userId,
      getMigrationClient: async () => handle.client,
      getNow: () => clientTs,
      logger: () => {},
    });
    vi.mocked(enqueueOutboxUpsert).mockClear();
  });

  afterEach(async () => {
    await nutritionDualWriteIdle();
    unregister();
    clearNutritionSqliteCache();
    handle.close();
  });

  it("uses the current shopping snapshot while an unrelated write is queued", async () => {
    await installShoppingSnapshot(emptyList, "2026-12-21T09:59:00.000Z");
    expect(persistNutritionShoppingList(localList)).toBe(true);
    await nutritionDualWriteIdle();
    expect(await readShoppingSnapshot()).toMatchObject(localList);

    await installShoppingSnapshot(emptyList, "2026-12-21T10:01:00.000Z");
    expect(await readShoppingSnapshot()).toEqual(emptyList);
    clientTs = "2026-12-21T10:02:00.000Z";
    triggerNutritionDualWrite(emptyState, {
      ...emptyState,
      waterLog: { "2026-12-21": 250 },
    });
    expect(hasPendingNutritionDualWrites()).toBe(true);
    expect(persistNutritionShoppingList(localList)).toBe(true);
    await nutritionDualWriteIdle();

    expect(await readShoppingSnapshot()).toMatchObject(localList);
  });

  it("queues removal and immediate undo before SQLite has read back the removal", async () => {
    await installShoppingSnapshot(localList, "2026-12-21T09:59:00.000Z");
    expect(persistNutritionShoppingList(emptyList)).toBe(true);
    clientTs = "2026-12-21T10:01:00.000Z";
    expect(persistNutritionShoppingList(localList)).toBe(true);
    await nutritionDualWriteIdle();

    const writtenLists = vi
      .mocked(enqueueOutboxUpsert)
      .mock.calls.flatMap(([, input]) =>
        input.table === "nutrition_shopping_list"
          ? [JSON.parse(String(input.row["data_json"])) as unknown]
          : [],
      );
    expect(writtenLists).toMatchObject([emptyList, localList]);
    expect(await readShoppingSnapshot()).toMatchObject(localList);
  });
});
