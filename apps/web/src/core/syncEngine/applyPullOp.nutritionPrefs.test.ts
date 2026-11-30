import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import type { Database as BetterSqliteDatabase } from "better-sqlite3";

import {
  createSqliteAdapter,
  type SqliteMigrationClient,
} from "@sergeant/db-schema/migrate/sqlite";
import { NUTRITION_CLIENT_MIGRATIONS } from "@sergeant/db-schema/sqlite";
import { runMigrations } from "@sergeant/db-schema/migrate/runner";

import {
  applyPullOp,
  __resetApplyPullOpCachesForTests,
} from "./applyPullOp.js";

function makeSqliteClient(db: BetterSqliteDatabase): SqliteMigrationClient {
  return {
    exec(sql) {
      db.exec(sql);
    },
    run(sql, params) {
      db.prepare(sql).run(...(params as unknown[]));
    },
    all(sql, params) {
      const stmt = db.prepare(sql);
      return (
        params ? stmt.all(...(params as unknown[])) : stmt.all()
      ) as never;
    },
  };
}

const userId = "user-1";
const T_A = "2026-11-30T10:00:00.000Z";
const T_B = "2026-11-30T09:00:00.000Z";
const T_A1 = "2026-11-30T10:00:00.001Z";

function prefsOp(prefs: unknown, clientTs: string, id = 1) {
  return {
    id,
    table: "nutrition_prefs",
    op: "update" as const,
    row: { user_id: userId, prefs_json: prefs, active_pantry_id: null },
    client_ts: clientTs,
    server_ts: clientTs,
    origin_device_id: null,
  };
}

describe("applyPullOp - nutrition_prefs: злиття ключів на pull", () => {
  let db: BetterSqliteDatabase;
  let client: SqliteMigrationClient;

  async function readPrefs(): Promise<Record<string, unknown>> {
    const rows = await client.all<{ prefs_json: string }>(
      `SELECT prefs_json FROM nutrition_prefs WHERE user_id = ?`,
      [userId],
    );
    return JSON.parse(rows[0]!.prefs_json) as Record<string, unknown>;
  }

  beforeEach(async () => {
    __resetApplyPullOpCachesForTests();
    db = new Database(":memory:");
    client = makeSqliteClient(db);
    await runMigrations({
      adapter: createSqliteAdapter(client),
      files: NUTRITION_CLIENT_MIGRATIONS,
      tableName: "__nutrition_migrations",
    });
    await client.run(
      `INSERT INTO nutrition_prefs (user_id, prefs_json, updated_at) VALUES (?, ?, ?)`,
      [
        userId,
        JSON.stringify({
          recipePantryMode: "only",
          kitchenEquipmentCustom: [],
          dailyTargetKcal: 2000,
        }),
        T_A,
      ],
    );
  });

  afterEach(() => {
    db.close();
  });

  it("оп B старший за локальний рядок A - skipped, рядок не змінюється", async () => {
    const out = await applyPullOp(
      client,
      prefsOp({ kitchenEquipmentCustom: ["Тандир"] }, T_B),
      userId,
      "device-a",
    );
    expect(out).toBe("skipped");
    expect((await readPrefs())["kitchenEquipmentCustom"]).toEqual([]);
  });

  it("follow-up на 1 мс новіший: applied, прилад зʼявився, локальний ключ лишився", async () => {
    const out = await applyPullOp(
      client,
      prefsOp(
        JSON.stringify({
          recipePantryMode: "only",
          kitchenEquipmentCustom: ["Тандир"],
        }),
        T_A1,
      ),
      userId,
      "device-a",
    );
    expect(out).toBe("applied");
    expect(await readPrefs()).toEqual({
      recipePantryMode: "only",
      kitchenEquipmentCustom: ["Тандир"],
      dailyTargetKcal: 2000,
    });
  });

  it("вхідний порожній масив перекриває локальний непорожній", async () => {
    await client.run(
      `UPDATE nutrition_prefs SET prefs_json = ? WHERE user_id = ?`,
      [JSON.stringify({ kitchenEquipmentCustom: ["Мангал"] }), userId],
    );
    await applyPullOp(
      client,
      prefsOp({ kitchenEquipmentCustom: [] }, T_A1),
      userId,
      "device-a",
    );
    expect((await readPrefs())["kitchenEquipmentCustom"]).toEqual([]);
  });

  it("вхідний prefs_json обʼєктом теж зливається", async () => {
    const out = await applyPullOp(
      client,
      prefsOp({ recipePantryMode: "free" }, T_A1),
      userId,
      "device-a",
    );
    expect(out).toBe("applied");
    expect(await readPrefs()).toMatchObject({
      recipePantryMode: "free",
      dailyTargetKcal: 2000,
    });
  });

  it("без локального рядка вхідне застосовується як є", async () => {
    await client.run(`DELETE FROM nutrition_prefs WHERE user_id = ?`, [userId]);
    const out = await applyPullOp(
      client,
      prefsOp(JSON.stringify({ a: 1 }), T_A1),
      userId,
      "device-a",
    );
    expect(out).toBe("applied");
    expect(await readPrefs()).toEqual({ a: 1 });
  });
});
