// Status: Active
import type { Pantry } from "@sergeant/nutrition-domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPullOp } from "../../../../../core/syncEngine/applyPullOp.js";
import { enqueueOutboxUpsert } from "../../../../../core/syncEngine/enqueueOutboxUpsert.js";
import {
  extractPantrySnapshots,
  persistPantries,
} from "../../nutritionStorage.js";
import {
  clearNutritionSqliteCache,
  refreshNutritionSqliteState,
} from "../../sqliteReader.js";
import {
  __clearNutritionDualWriteContextForTests,
  dualWriteNutritionState,
  hasPendingNutritionDualWrites,
  nutritionDualWriteIdle,
  registerNutritionDualWriteContext,
  triggerNutritionDualWrite,
  type NutritionDualWriteState,
} from "../index.js";
import { createTestSqlite, type TestSqliteHandle } from "./testSqlite.js";

vi.mock("../../../../../core/syncEngine/enqueueOutboxUpsert.js", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));

const userId = "user-1";
const start = Date.parse("2026-05-01T10:00:00.000Z");
const outbox = vi.mocked(enqueueOutboxUpsert);
const emptyState: NutritionDualWriteState = {
  meals: [],
  pantries: [],
  prefs: null,
  recipes: [],
  waterLog: {},
  shoppingList: null,
  pantryEvents: [],
};

function pantries(qty: number): Pantry[] {
  return [
    {
      id: "home",
      name: "Комора",
      text: "",
      items: [{ id: "eggs", name: "яйця", qty, unit: "шт", notes: null }],
    },
  ];
}

let handle: TestSqliteHandle;

beforeEach(async () => {
  outbox.mockClear();
  handle = await createTestSqlite();
  let tick = 0;
  registerNutritionDualWriteContext({
    getUserId: () => userId,
    getMigrationClient: async () => handle.client,
    getNow: () => new Date(start + (tick += 1000)).toISOString(),
    logger: () => {},
  });
  await dualWriteNutritionState(emptyState, {
    ...emptyState,
    pantries: extractPantrySnapshots(pantries(2)),
  });
  await refreshNutritionSqliteState(handle.client, userId);
  outbox.mockClear();
});

afterEach(async () => {
  await nutritionDualWriteIdle();
  __clearNutritionDualWriteContextForTests();
  clearNutritionSqliteCache();
  handle.close();
});

function qtyRows() {
  return handle.client.all<{ qty: number }>(
    "SELECT qty FROM nutrition_pantry_items WHERE id = 'eggs' AND deleted_at IS NULL",
  );
}

function itemWrites() {
  return outbox.mock.calls
    .map(([, input]) => input)
    .filter((input) => input.table === "nutrition_pantry_items");
}

describe("SQLite: черга знімків комори", () => {
  it("бере кількість із нового pull, коли в черзі лишився тільки запис води", async () => {
    expect(persistPantries(undefined, undefined, pantries(5))).toBe(true);
    await nutritionDualWriteIdle();
    const [local] = itemWrites();
    expect(local?.row["qty"]).toBe(5);
    if (!local) throw new Error("Немає локального запису комори");

    const remoteTs = new Date(start + 2500).toISOString();
    const outcome = await applyPullOp(
      handle.client,
      {
        id: 1,
        table: "nutrition_pantry_items",
        op: "insert",
        row: { ...local.row, qty: 7, updated_at: remoteTs },
        client_ts: remoteTs,
        server_ts: remoteTs,
        origin_device_id: "device-b",
      },
      userId,
      "device-a",
    );
    expect(outcome).toBe("applied");
    await refreshNutritionSqliteState(handle.client, userId);
    expect(await qtyRows()).toEqual([{ qty: 7 }]);
    outbox.mockClear();

    triggerNutritionDualWrite(emptyState, {
      ...emptyState,
      waterLog: { "2026-05-01": 250 },
    });
    expect(hasPendingNutritionDualWrites()).toBe(true);
    expect(persistPantries(undefined, undefined, pantries(5))).toBe(true);
    await nutritionDualWriteIdle();
    expect(await qtyRows()).toEqual([{ qty: 5 }]);
    expect(itemWrites().map(({ row }) => row["qty"])).toEqual([5]);
  });

  it("ставить обидві зміни в чергу, коли швидке скасування повертає початкову кількість", async () => {
    expect(persistPantries(undefined, undefined, pantries(5))).toBe(true);
    expect(persistPantries(undefined, undefined, pantries(2))).toBe(true);
    await nutritionDualWriteIdle();
    expect(await qtyRows()).toEqual([{ qty: 2 }]);
    expect(itemWrites().map(({ row }) => row["qty"])).toEqual([5, 2]);
  });
});
