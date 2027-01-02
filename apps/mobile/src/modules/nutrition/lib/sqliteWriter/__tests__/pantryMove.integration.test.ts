import Database from "better-sqlite3";

import { enqueueOutboxUpsert } from "@/core/syncEngine/enqueueOutboxUpsert";
import {
  migrateNutrition,
  type SqliteMigrationClient,
} from "../../clientMigrate";
import {
  clearNutritionSqliteCache,
  refreshNutritionSqliteState,
} from "../../sqliteReader";
import { applyNutritionDualWriteOps } from "../adapter";
import {
  diffNutritionDualWriteOps,
  type NutritionDualWriteState,
  type NutritionPantryItemSnapshot,
} from "../diff";

jest.mock("@/core/syncEngine/enqueueOutboxUpsert", () => ({
  enqueueOutboxUpsert: jest.fn().mockResolvedValue({ id: 1, inserted: true }),
}));

const userId = "user-1";
const seededAt = "2026-12-27T08:00:00.000Z";
const movedAt = "2026-12-27T08:01:00.000Z";
const sources = [
  { name: "Рис басматі", qty: 250, unit: "г", addedAt: "2026-12-27" },
];
const item = {
  id: "pi_rice",
  name: "Рис",
  qty: 250,
  unit: "г",
  notes: null,
  sources: JSON.stringify(sources),
};
const empty: NutritionDualWriteState = {
  meals: [],
  pantries: [],
  prefs: null,
  recipes: [],
  shoppingList: null,
  waterLog: {},
};

function pantryState(
  fridgeItems: readonly NutritionPantryItemSnapshot[],
  homeItems: readonly NutritionPantryItemSnapshot[],
): NutritionDualWriteState {
  return {
    ...empty,
    pantries: [
      {
        id: "fridge",
        name: "Холодильник",
        text: "",
        items: fridgeItems,
      },
      {
        id: "home",
        name: "Комора",
        text: "",
        items: homeItems,
      },
    ],
  };
}

function stateWithItemIn(pantryId: string): NutritionDualWriteState {
  return pantryId === "fridge"
    ? pantryState([item], [])
    : pantryState([], [item]);
}

function sqliteClient(db: ReturnType<typeof Database>): SqliteMigrationClient {
  return {
    exec(sql) {
      db.exec(sql);
    },
    run(sql, params) {
      db.prepare(sql).run(...(params ?? []));
    },
    all<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): R[] {
      return db.prepare(sql).all(...(params ?? [])) as R[];
    },
  };
}

describe("mobile pantry moves in SQLite", () => {
  let db: ReturnType<typeof Database>;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = sqliteClient(db);
    await migrateNutrition(client);
  });

  afterEach(() => {
    clearNutritionSqliteCache();
    db.close();
  });

  it.each([
    ["fridge", "home"],
    ["home", "fridge"],
  ])("moves the same live item from %s to %s", async (from, to) => {
    const prev = stateWithItemIn(from);
    expect(
      await applyNutritionDualWriteOps(
        client,
        diffNutritionDualWriteOps(empty, prev),
        { userId, clientTs: seededAt },
      ),
    ).toEqual({ applied: 2, errored: 0, skipped: 0 });
    jest.mocked(enqueueOutboxUpsert).mockClear();

    const next = stateWithItemIn(to);
    expect(
      await applyNutritionDualWriteOps(
        client,
        diffNutritionDualWriteOps(prev, next),
        { userId, clientTs: movedAt },
      ),
    ).toEqual({ applied: 2, errored: 0, skipped: 0 });

    const itemOps = jest
      .mocked(enqueueOutboxUpsert)
      .mock.calls.map(([, op]) => op)
      .filter((op) => op.table === "nutrition_pantry_items");
    expect(itemOps).toEqual([
      expect.objectContaining({
        op: "insert",
        row: expect.objectContaining({
          id: item.id,
          pantry_id: to,
          qty: item.qty,
          sources: item.sources,
        }),
      }),
    ]);

    const rows = await client.all(
      `SELECT id, pantry_id, qty, sources, updated_at, deleted_at
         FROM nutrition_pantry_items WHERE user_id = ?`,
      [userId],
    );
    expect(rows).toEqual([
      {
        id: item.id,
        pantry_id: to,
        qty: item.qty,
        sources: item.sources,
        updated_at: movedAt,
        deleted_at: null,
      },
    ]);
    const cache = await refreshNutritionSqliteState(client, userId);
    expect(cache.pantries.find((pantry) => pantry.id === from)?.items).toEqual(
      [],
    );
    expect(cache.pantries.find((pantry) => pantry.id === to)?.items).toEqual([
      { ...item, sources },
    ]);
  });

  it("swaps two items in one batch and deletes an item removed from both places", async () => {
    const tea = { id: "pi_tea", name: "Чай", qty: 80, unit: "г", notes: null };
    const milk = {
      id: "pi_milk",
      name: "Молоко",
      qty: 1,
      unit: "л",
      notes: null,
    };
    const prev = pantryState([item, milk], [tea]);
    const next = pantryState([tea], [item]);
    expect(
      await applyNutritionDualWriteOps(
        client,
        diffNutritionDualWriteOps(empty, prev),
        { userId, clientTs: seededAt },
      ),
    ).toEqual({ applied: 2, errored: 0, skipped: 0 });

    expect(
      await applyNutritionDualWriteOps(
        client,
        diffNutritionDualWriteOps(prev, next),
        { userId, clientTs: movedAt },
      ),
    ).toEqual({ applied: 2, errored: 0, skipped: 0 });

    const readRows = () =>
      client.all(
        `SELECT id, pantry_id, qty, sources, deleted_at
         FROM nutrition_pantry_items WHERE user_id = ? ORDER BY id`,
        [userId],
      );
    const afterSwap = await readRows();
    expect(afterSwap).toEqual([
      {
        id: milk.id,
        pantry_id: "fridge",
        qty: milk.qty,
        sources: null,
        deleted_at: movedAt,
      },
      {
        id: item.id,
        pantry_id: "home",
        qty: item.qty,
        sources: item.sources,
        deleted_at: null,
      },
      {
        id: tea.id,
        pantry_id: "fridge",
        qty: tea.qty,
        sources: null,
        deleted_at: null,
      },
    ]);

    await applyNutritionDualWriteOps(
      client,
      diffNutritionDualWriteOps(next, prev),
      {
        userId,
        clientTs: "2026-12-27T08:00:30.000Z",
      },
    );
    expect(await readRows()).toEqual(afterSwap);
  });
});
