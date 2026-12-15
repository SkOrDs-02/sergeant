import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { SyncV2Op } from "../../../http/schemas.js";
import {
  bootIntegrationHarness,
  INTEGRATION_TIMEOUT_MS,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
  type IntegrationHarness,
} from "../../../test/createIntegrationApp.js";
import { applyWithUniqueViolationRetry } from "../syncV2-core.js";
import { applyNutritionPantryEvents } from "./applyPantryEvents.js";
import { applyNutritionGoalPeriods } from "./applySyncGoals.js";
import { applyNutritionWaterLog } from "./applySyncFullState.js";
import { applyNutritionMeals } from "./applySync.js";

/**
 * Стрес-тести nutrition apply-шляху на справжньому Postgres. In-memory модель
 * (`*.stress.test.ts`) не вміє те, що доводиться тут: реальний
 * `ON CONFLICT DO NOTHING` під паралельними з'єднаннями, межі типів колонок
 * (REAL, INTEGER), btree-ліміт ключа, CHECK-и й гонку INSERT/INSERT з
 * `applyWithUniqueViolationRetry`.
 */

const U1 = "stress-u1";
const U2 = "stress-u2";
const TS = new Date("2026-07-25T08:00:00.000Z");

let harness: IntegrationHarness | undefined;
let dockerAvailable = false;

beforeAll(async () => {
  try {
    harness = await bootIntegrationHarness({ app: false });
    dockerAvailable = true;
  } catch (e) {
    if (process.env["CI"]) throw e;
    console.warn(
      `[nutrition apply stress integration] Skipping: testcontainers unavailable: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await shutdownIntegrationHarness();
}, INTEGRATION_TIMEOUT_MS);

beforeEach(async () => {
  if (!harness || !dockerAvailable) return;
  await truncateIntegrationTables(harness.pool);
  await seedIntegrationUser(harness.pool, U1);
  await seedIntegrationUser(harness.pool, U2);
});

const asClient = (pool: Pool) => pool as unknown as PoolClient;

function op(table: string, row: Record<string, unknown>): SyncV2Op {
  return {
    op: "insert",
    table,
    row,
    client_ts: TS.toISOString(),
    idempotency_key: "k",
  } as unknown as SyncV2Op;
}

const event = (id: string, user = U1, over: Record<string, unknown> = {}) => ({
  id,
  user_id: user,
  pantry_id: "home",
  item_key: "молоко",
  kind: "consume",
  delta_qty: -250,
  unit: "г",
  ...over,
});

/** Детермінований нестискуваний рядок: pglz не зможе вкласти ключ у btree-ліміт. */
function incompressible(len: number): string {
  let out = "";
  for (let i = 0; out.length < len; i++) {
    out += createHash("sha256").update(`seed-${i}`).digest("hex");
  }
  return out.slice(0, len);
}

describe("pantry_events: справжній ON CONFLICT", () => {
  it(
    "50 паралельних доставок тієї самої події дають один рядок і 50 applied",
    async (ctx) => {
      if (!harness) return ctx.skip();
      const pool = harness.pool;
      const results = await Promise.all(
        Array.from({ length: 50 }, () =>
          applyNutritionPantryEvents(
            asClient(pool),
            op("nutrition_pantry_events", event("evt-1")),
            U1,
            TS,
          ),
        ),
      );
      expect(results.every((r) => r.status === "applied")).toBe(true);
      const { rows } = await pool.query(
        `SELECT user_id, delta_qty FROM nutrition_pantry_events`,
      );
      expect(rows).toEqual([{ user_id: U1, delta_qty: -250 }]);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "той самий id у двох користувачів паралельно: два рядки, ретракція не перетинається",
    async (ctx) => {
      if (!harness) return ctx.skip();
      const pool = harness.pool;
      await Promise.all(
        [U1, U2].map((u) =>
          applyNutritionPantryEvents(
            asClient(pool),
            op("nutrition_pantry_events", event("evt-1", u)),
            u,
            TS,
          ),
        ),
      );
      await applyNutritionPantryEvents(
        asClient(pool),
        { ...op("nutrition_pantry_events", event("evt-1", U2)), op: "delete" },
        U2,
        TS,
      );
      const { rows } = await pool.query<{ user_id: string; dead: boolean }>(
        `SELECT user_id, deleted_at IS NOT NULL AS dead
         FROM nutrition_pantry_events ORDER BY user_id`,
      );
      expect(rows).toEqual([
        { user_id: U1, dead: false },
        { user_id: U2, dead: true },
      ]);
    },
    INTEGRATION_TIMEOUT_MS,
  );
});

describe("межі, яких БД не прощає: хендлер відмовляє чисто, а не падає в apply_failed", () => {
  it(
    "id, що не вміщається в btree-ключ",
    async (ctx) => {
      if (!harness) return ctx.skip();
      const pool = harness.pool;
      const id = incompressible(12_000);
      await expect(
        pool.query(
          `INSERT INTO nutrition_pantry_events (id, user_id, pantry_id, item_key, kind, delta_qty)
         VALUES ($1, $2, 'home', 'k', 'consume', -1)`,
          [id, U1],
        ),
      ).rejects.toMatchObject({ code: "54000" });
      await expect(
        applyNutritionPantryEvents(
          asClient(pool),
          op("nutrition_pantry_events", event(id)),
          U1,
          TS,
        ),
      ).resolves.toEqual({ status: "rejected", reason: "text_too_long" });
      await expect(
        applyNutritionPantryEvents(
          asClient(pool),
          op("nutrition_pantry_events", event("e", U1, { pantry_id: id })),
          U1,
          TS,
        ),
      ).resolves.toEqual({ status: "rejected", reason: "text_too_long" });
      await expect(
        applyNutritionMeals(
          asClient(pool),
          op("nutrition_meals", {
            id,
            user_id: U1,
            eaten_at: TS.toISOString(),
          }),
          U1,
          TS,
        ),
      ).resolves.toEqual({ status: "rejected", reason: "text_too_long" });
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "кількість за межею REAL (1e39)",
    async (ctx) => {
      if (!harness) return ctx.skip();
      const pool = harness.pool;
      await expect(
        pool.query(
          `INSERT INTO nutrition_pantry_events (id, user_id, pantry_id, item_key, kind, delta_qty)
         VALUES ('big', $1, 'home', 'k', 'consume', 1e39)`,
          [U1],
        ),
      ).rejects.toMatchObject({ code: "22003" });
      await expect(
        applyNutritionPantryEvents(
          asClient(pool),
          op("nutrition_pantry_events", event("big", U1, { delta_qty: 1e39 })),
          U1,
          TS,
        ),
      ).resolves.toEqual({ status: "rejected", reason: "invalid_qty" });
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "date_key води: CHECK ловить лише форму, календар - хендлер",
    async (ctx) => {
      if (!harness) return ctx.skip();
      const pool = harness.pool;
      await expect(
        pool.query(
          `INSERT INTO nutrition_water_log (user_id, date_key, volume_ml) VALUES ($1, 'garbage', 1)`,
          [U1],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await pool.query(
        `INSERT INTO nutrition_water_log (user_id, date_key, volume_ml) VALUES ($1, '2026-02-30', 1)`,
        [U1],
      );
      await pool.query(`TRUNCATE nutrition_water_log`);
      for (const date_key of ["garbage", "2026-02-30"]) {
        await expect(
          applyNutritionWaterLog(
            asClient(pool),
            op("nutrition_water_log", { user_id: U1, date_key, volume_ml: 1 }),
            U1,
            TS,
          ),
        ).resolves.toEqual({ status: "rejected", reason: "missing_date_key" });
      }
      const { rows } = await pool.query(`SELECT 1 FROM nutrition_water_log`);
      expect(rows).toHaveLength(0);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "дробовий kcal/water_ml цілі: INTEGER-колонка відмовляє, хендлер зводить до цілого",
    async (ctx) => {
      if (!harness) return ctx.skip();
      const pool = harness.pool;
      await expect(
        pool.query(
          `INSERT INTO nutrition_goal_periods (id, user_id, effective_from, kcal)
         VALUES ('raw', $1, '2026-07-25', $2)`,
          [U1, 1800.7],
        ),
      ).rejects.toMatchObject({ code: "22P02" });
      await expect(
        applyNutritionGoalPeriods(
          asClient(pool),
          op("nutrition_goal_periods", {
            id: "gp-1",
            user_id: U1,
            effective_from: "2026-07-25",
            kcal: 1800.7,
            water_ml: 2500.4,
          }),
          U1,
          TS,
        ),
      ).resolves.toEqual({ status: "applied" });
      const { rows } = await pool.query(
        `SELECT kcal, water_ml FROM nutrition_goal_periods`,
      );
      expect(rows).toEqual([{ kcal: 1800, water_ml: 2500 }]);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "періоди цілей з однаковим effective_from зберігаються обидва",
    async (ctx) => {
      if (!harness) return ctx.skip();
      const pool = harness.pool;
      for (const [id, kcal] of [
        ["gp-a", 1800],
        ["gp-b", 2200],
      ] as const) {
        await applyNutritionGoalPeriods(
          asClient(pool),
          op("nutrition_goal_periods", {
            id,
            user_id: U1,
            effective_from: "2026-07-25",
            kcal,
          }),
          U1,
          TS,
        );
      }
      const { rows } = await pool.query(
        `SELECT id, kcal FROM nutrition_goal_periods ORDER BY id`,
      );
      expect(rows).toEqual([
        { id: "gp-a", kcal: 1800 },
        { id: "gp-b", kcal: 2200 },
      ]);
    },
    INTEGRATION_TIMEOUT_MS,
  );
});

describe("meals: гонка двох створень одного id", () => {
  it(
    "новіша мітка перемагає за будь-якого переплетення, 23505 ловить retry-обгортка",
    async (ctx) => {
      if (!harness) return ctx.skip();
      const pool = harness.pool;
      const apply = async (id: string, name: string, ts: Date) => {
        const c = await pool.connect();
        try {
          await c.query("BEGIN");
          await c.query("SAVEPOINT op_apply");
          const res = await applyWithUniqueViolationRetry(c, () =>
            applyNutritionMeals(
              c,
              op("nutrition_meals", {
                id,
                user_id: U1,
                name,
                eaten_at: TS.toISOString(),
              }),
              U1,
              ts,
            ),
          );
          await c.query("COMMIT");
          return res;
        } catch (err) {
          await c.query("ROLLBACK").catch(() => {});
          throw err;
        } finally {
          c.release();
        }
      };
      for (let round = 0; round < 10; round++) {
        const id = `race-${round}`;
        const older = new Date(TS.getTime() + 1000);
        const newer = new Date(TS.getTime() + 2000);
        const [a, b] =
          round % 2 === 0
            ? await Promise.all([
                apply(id, "older", older),
                apply(id, "newer", newer),
              ])
            : await Promise.all([
                apply(id, "newer", newer),
                apply(id, "older", older),
              ]);
        const [olderRes, newerRes] = round % 2 === 0 ? [a, b] : [b, a];
        expect(newerRes).toEqual({ status: "applied" });
        expect(["applied", "rejected"]).toContain(olderRes.status);
        const { rows } = await pool.query(
          `SELECT name FROM nutrition_meals WHERE id = $1`,
          [id],
        );
        expect(rows).toEqual([{ name: "newer" }]);
      }
    },
    INTEGRATION_TIMEOUT_MS,
  );
});
