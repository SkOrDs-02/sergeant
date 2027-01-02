/** Status: Active — SQLite round-trip for the mobile Nutrition backup. */
import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import { migrateNutrition } from "../clientMigrate";
import { applyNutritionBackupPayload } from "../nutritionBackup";
import {
  clearNutritionSqliteCache,
  refreshNutritionSqliteState,
} from "../sqliteReader";
import {
  __clearNutritionDualWriteContextForTests,
  registerNutritionDualWriteContext,
} from "../sqliteWriter";

const userId = "nutrition-backup-user";
const timestamp = "2026-12-28T08:00:00.000Z";
const backup = {
  kind: "hub-nutrition-backup",
  schemaVersion: 1,
  data: {
    pantries: [{ id: "fridge", name: "Холодильник", text: "", items: [] }],
    activePantryId: "fridge",
    prefs: { favoriteFoodIds: ["food-1"] },
  },
};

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

describe("mobile Nutrition backup SQLite restore", () => {
  let db: ReturnType<typeof Database>;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = sqliteClient(db);
    await migrateNutrition(client);
    await migrateRoutine(client);
    await refreshNutritionSqliteState(client, userId);
  });

  afterEach(() => {
    __clearNutritionDualWriteContextForTests();
    clearNutritionSqliteCache();
    db.close();
  });

  function register(
    getMigrationClient: () => Promise<SqliteMigrationClient | null> = async () =>
      client,
    at = timestamp,
  ) {
    registerNutritionDualWriteContext({
      getUserId: () => userId,
      getMigrationClient,
      getNow: () => at,
      logger: () => {},
    });
  }

  it("waits for SQLite and restores preferences with the selected pantry together", async () => {
    let release!: (value: SqliteMigrationClient | null) => void;
    const ready = new Promise<SqliteMigrationClient | null>((resolve) => {
      release = resolve;
    });
    register(() => ready);

    let completed = false;
    const restore = Promise.resolve(applyNutritionBackupPayload(backup)).then(
      () => {
        completed = true;
      },
    );

    try {
      await Promise.resolve();
      expect(completed).toBe(false);
      expect(db.prepare("SELECT id FROM nutrition_pantries").all()).toEqual([]);

      release(client);
      await restore;

      const restored = await refreshNutritionSqliteState(client, userId);
      expect(restored.pantries).toEqual(backup.data.pantries);
      expect(restored.activePantryId).toBe("fridge");
      expect(restored.prefs?.favoriteFoodIds).toEqual(["food-1"]);
    } finally {
      release(null);
      await restore.catch(() => {});
    }
  });

  it("rejects an unregistered writer and an unavailable database", async () => {
    await expect(applyNutritionBackupPayload(backup)).rejects.toThrow(
      /сховище/i,
    );

    register(async () => null);
    await expect(applyNutritionBackupPayload(backup)).rejects.toThrow(
      /сховище/i,
    );
    expect(db.prepare("SELECT id FROM nutrition_pantries").all()).toEqual([]);
  });

  it("rejects a restore until the current SQLite state has been read", async () => {
    const getMigrationClient = jest.fn(async () => client);
    register(getMigrationClient);
    clearNutritionSqliteCache();

    await expect(applyNutritionBackupPayload(backup)).rejects.toThrow(
      /завантажуються/,
    );
    expect(getMigrationClient).not.toHaveBeenCalled();
  });

  it("reports a SQLite failure even when another slice was written", async () => {
    db.exec(`CREATE TRIGGER reject_prefs BEFORE INSERT ON nutrition_prefs
      BEGIN SELECT RAISE(FAIL, 'prefs restore failed'); END;`);
    register();

    await expect(applyNutritionBackupPayload(backup)).rejects.toThrow(
      /не вдалося відновити/i,
    );
    expect(db.prepare("SELECT id FROM nutrition_pantries").all()).toEqual([
      { id: "fridge" },
    ]);
    expect(db.prepare("SELECT user_id FROM nutrition_prefs").all()).toEqual([]);
  });

  it("leaves omitted slices alone and accepts a no-op preferences restore", async () => {
    register();
    await applyNutritionBackupPayload(backup);
    const getMigrationClient = jest.fn(async () => client);
    register(getMigrationClient, "2026-12-28T08:01:00.000Z");

    await applyNutritionBackupPayload({
      ...backup,
      data: { prefs: backup.data.prefs },
    });
    expect(getMigrationClient).not.toHaveBeenCalled();

    await applyNutritionBackupPayload({
      ...backup,
      data: {
        log: {
          "2026-12-28": {
            meals: [
              { id: "meal-1", name: "Суп", time: "12:00", mealType: "lunch" },
            ],
          },
        },
      },
    });

    const restored = await refreshNutritionSqliteState(client, userId);
    expect(restored.pantries).toEqual(backup.data.pantries);
    expect(restored.activePantryId).toBe("fridge");
    expect(restored.prefs?.favoriteFoodIds).toEqual(["food-1"]);
    expect(restored.log["2026-12-28"]?.meals).toMatchObject([
      { id: "meal-1", name: "Суп" },
    ]);

    register(async () => client, "2026-12-28T08:02:00.000Z");
    await applyNutritionBackupPayload({
      ...backup,
      data: { pantries: [], log: {} },
    });
    const emptied = await refreshNutritionSqliteState(client, userId);
    expect(emptied.pantries).toEqual([]);
    expect(emptied.log).toEqual({});
    expect(emptied.prefs?.favoriteFoodIds).toEqual(["food-1"]);
  });
});
