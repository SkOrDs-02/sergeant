/** Status: Active */
import { act, renderHook } from "@testing-library/react-native";
import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { useFinykSqliteReadTick } from "@/modules/finyk/lib/sqliteReadGate";
import {
  clearFinykSqliteCache,
  getCachedFinykSqliteState,
} from "@/modules/finyk/lib/sqliteReader";
import { useFizrukSqliteReadTick } from "@/modules/fizruk/lib/sqliteReadGate";
import {
  clearFizrukSqliteCache,
  getCachedFizrukSqliteState,
} from "@/modules/fizruk/lib/sqliteReader";
import { useNutritionSqliteReadTick } from "@/modules/nutrition/lib/sqliteReadGate";
import {
  clearNutritionSqliteCache,
  getCachedNutritionSqliteState,
} from "@/modules/nutrition/lib/sqliteReader";
import { useRoutineSqliteReadTick } from "@/modules/routine/lib/sqliteReadGate";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  getCachedSqliteCompletions,
  getCachedSqliteRoutineState,
} from "@/modules/routine/lib/sqliteReader";

import { applyPullOp } from "./applyPullOp";
import { ensurePullSchemas } from "./ensurePullSchemas";
import { refreshCachesAfterPull } from "./refreshCachesAfterPull";

const date = "2026-07-10";
const timestamp = `${date}T08:00:00.000Z`;
const changes = {
  routine_habit_order: {
    mine: { order_json: ["habit-1"] },
    other: { order_json: ["habit-2"] },
  },
  routine_entries: {
    mine: { id: `habit-1:${date}`, name: "Run" },
    other: { id: `habit-2:${date}`, name: "Swim" },
  },
  finyk_hidden_accounts: {
    mine: { account_id: "mine-bank" },
    other: { account_id: "other-bank" },
  },
  fizruk_wellbeing: {
    mine: { date_key: date, energy: 4 },
    other: { date_key: date, energy: 1 },
  },
  nutrition_water_log: {
    mine: { date_key: date, volume_ml: 350 },
    other: { date_key: date, volume_ml: 900 },
  },
};

function useModuleTicks() {
  return {
    routine: useRoutineSqliteReadTick(),
    finyk: useFinykSqliteReadTick(),
    fizruk: useFizrukSqliteReadTick(),
    nutrition: useNutritionSqliteReadTick(),
  };
}

describe("оновлення мобільних кешів після pull", () => {
  let db: InstanceType<typeof Database>;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = {
      exec: (sql) => {
        db.exec(sql);
      },
      run: (sql, params) => {
        db.prepare(sql).run(...params);
      },
      all: <Row extends Record<string, unknown>>(
        sql: string,
        params: readonly unknown[] = [],
      ) => db.prepare<unknown[], Row>(sql).all(...params),
    };
    await ensurePullSchemas(client);

    for (const [table, rows] of Object.entries(changes)) {
      for (const [userId, row] of Object.entries(rows)) {
        await expect(
          applyPullOp(
            client,
            {
              id: 1,
              table,
              op: "insert",
              row: { ...row, user_id: userId },
              client_ts: timestamp,
              server_ts: timestamp,
              origin_device_id: "remote",
            },
            userId,
            "local",
          ),
        ).resolves.toBe("applied");
      }
    }
  });

  afterEach(() => {
    clearSqliteCompletionsCache();
    clearSqliteRoutineStateCache();
    clearFinykSqliteCache();
    clearFizrukSqliteCache();
    clearNutritionSqliteCache();
    db.close();
  });

  it("оновлює дані всіх зачеплених модулів для поточного акаунта", async () => {
    const { result } = renderHook(useModuleTicks);
    const before = result.current;
    await act(() =>
      refreshCachesAfterPull(client, "mine", new Set(Object.keys(changes))),
    );

    expect(getCachedSqliteRoutineState().habitOrder).toEqual(["habit-1"]);
    expect(getCachedSqliteCompletions().completions).toEqual({
      "habit-1": [date],
    });
    expect(getCachedFinykSqliteState().hiddenAccounts).toEqual(["mine-bank"]);
    expect(getCachedFizrukSqliteState().wellbeing).toEqual([
      expect.objectContaining({ date, energy: 4 }),
    ]);
    expect(getCachedNutritionSqliteState().waterLog).toEqual({ [date]: 350 });
    expect(result.current).toEqual({
      routine: before.routine + 1,
      finyk: before.finyk + 1,
      fizruk: before.fizruk + 1,
      nutrition: before.nutrition + 1,
    });
  });

  it.each([
    { table: "routine_entries", module: "routine" },
    { table: "finyk_hidden_accounts", module: "finyk" },
    { table: "fizruk_wellbeing", module: "fizruk" },
    { table: "nutrition_water_log", module: "nutrition" },
  ] as const)(
    "сповіщає лише $module після отримання $table",
    async ({ table, module }) => {
      const { result } = renderHook(useModuleTicks);
      const before = result.current;
      await act(() => refreshCachesAfterPull(client, "mine", new Set([table])));
      expect(result.current).toEqual({
        ...before,
        [module]: before[module] + 1,
      });
    },
  );

  it.each([[], ["unknown_table"]].map((tables) => ({ tables })))(
    "ігнорує набір без підтримуваних таблиць ($tables)",
    async ({ tables }) => {
      const { result } = renderHook(useModuleTicks);
      const before = result.current;
      await act(() => refreshCachesAfterPull(client, "mine", new Set(tables)));
      expect(result.current).toEqual(before);
      expect(getCachedSqliteRoutineState().refreshedAt).toBeNull();
      expect(getCachedFinykSqliteState().refreshedAt).toBeNull();
      expect(getCachedFizrukSqliteState().refreshedAt).toBeNull();
      expect(getCachedNutritionSqliteState().refreshedAt).toBeNull();
    },
  );

  it("зберігає попередній кеш після збою читання та оновлює його при повторі", async () => {
    const { result } = renderHook(useModuleTicks);
    const water = new Set(["nutrition_water_log"]);
    await act(() => refreshCachesAfterPull(client, "mine", water));
    const before = result.current;
    const cached = getCachedNutritionSqliteState();

    db.exec("ALTER TABLE nutrition_water_log RENAME TO unavailable_water_log");
    await expect(refreshCachesAfterPull(client, "mine", water)).rejects.toThrow(
      "no such table: nutrition_water_log",
    );
    expect(result.current).toEqual(before);
    expect(getCachedNutritionSqliteState()).toBe(cached);

    db.exec("ALTER TABLE unavailable_water_log RENAME TO nutrition_water_log");
    db.prepare(
      "UPDATE nutrition_water_log SET volume_ml = ? WHERE user_id = ?",
    ).run(650, "mine");
    await act(() => refreshCachesAfterPull(client, "mine", water));
    expect(getCachedNutritionSqliteState().waterLog).toEqual({ [date]: 650 });
    expect(result.current).toEqual({
      ...before,
      nutrition: before.nutrition + 1,
    });
  });
});
