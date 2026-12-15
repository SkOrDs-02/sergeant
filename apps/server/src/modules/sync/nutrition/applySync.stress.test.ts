import fc from "fast-check";
import type { PoolClient } from "pg";
import { describe, expect, it } from "vitest";

import type { SyncV2Op } from "../../../http/schemas.js";
import type { AppliedStatus } from "../syncV2-types.js";
import {
  applyNutritionMeals,
  applyNutritionPantries,
  applyNutritionPantryItems,
  applyNutritionRecipes,
} from "./applySync.js";
import { applyNutritionPantryEvents } from "./applyPantryEvents.js";
import { applyNutritionGoalPeriods } from "./applySyncGoals.js";
import { applyNutritionPlans } from "./applyPlans.js";
import { applyNutritionWaterLog } from "./applySyncFullState.js";
import { ROW_ID_MAX_LEN } from "./idBound.js";
import { FakeDb, type Row } from "./__tests__/stressFakeDb.js";

/**
 * Стрес-тести LWW-хендлерів nutrition (meals / pantries / pantry_items /
 * recipes), plans, water_log і наскрізних меж вводу всіх хендлерів на
 * in-memory моделі (`stressFakeDb.ts`). Справжні гонки й CHECK-и: в
 * `applyNutrition.stress.integration.test.ts`.
 */

type Apply = (
  c: PoolClient,
  o: SyncV2Op,
  u: string,
  t: Date,
) => Promise<AppliedStatus>;

interface Spec {
  name: string;
  table: string;
  apply: Apply;
  row: (id: string, user: string, tag: string) => Row;
}

const U1 = "user-1";
const U2 = "user-2";
const BASE = Date.UTC(2026, 6, 25, 8, 0, 0);
const at = (sec: number) => new Date(BASE + sec * 1000);
const FC = { seed: 20261215, numRuns: 150 } as const;

const LWW: Spec[] = [
  {
    name: "meals",
    table: "nutrition_meals",
    apply: applyNutritionMeals,
    row: (id, user_id, name) => ({
      id,
      user_id,
      name,
      eaten_at: "2026-07-25T07:00:00.000Z",
    }),
  },
  {
    name: "pantries",
    table: "nutrition_pantries",
    apply: applyNutritionPantries,
    row: (id, user_id, name) => ({ id, user_id, name }),
  },
  {
    name: "pantry_items",
    table: "nutrition_pantry_items",
    apply: applyNutritionPantryItems,
    row: (id, user_id, name) => ({ id, user_id, name, pantry_id: "home" }),
  },
  {
    name: "recipes",
    table: "nutrition_recipes",
    apply: applyNutritionRecipes,
    row: (id, user_id, name) => ({ id, user_id, name, data_json: '{"k":1}' }),
  },
];

const APPEND: Spec[] = [
  {
    name: "pantry_events",
    table: "nutrition_pantry_events",
    apply: applyNutritionPantryEvents,
    row: (id, user_id) => ({
      id,
      user_id,
      pantry_id: "home",
      item_key: "молоко",
      kind: "consume",
      delta_qty: -1,
    }),
  },
  {
    name: "goal_periods",
    table: "nutrition_goal_periods",
    apply: applyNutritionGoalPeriods,
    row: (id, user_id) => ({
      id,
      user_id,
      effective_from: "2026-07-25",
      kcal: 2000,
    }),
  },
];

function op(
  table: string,
  row: Row,
  kind: SyncV2Op["op"] = "update",
): SyncV2Op {
  return {
    op: kind,
    table,
    row,
    client_ts: "x",
    idempotency_key: "k",
  } as unknown as SyncV2Op;
}

const run = (
  db: FakeDb,
  s: Spec,
  row: Row,
  kind: SyncV2Op["op"],
  user: string,
  ts: Date,
) => s.apply(db.client(), op(s.table, row, kind), user, ts);

/** Видимий стан рядка: надгробок або назва. Тіло надгробка не порівнюємо. */
function visible(db: FakeDb, s: Spec, user: string, id: string) {
  const r = db
    .rows(s.table)
    .find((x) => x["user_id"] === user && x["id"] === id);
  if (!r) return "ABSENT";
  return r["deleted_at"] != null ? "DEAD" : r["name"];
}

describe.each(LWW)("LWW-хендлер $name", (s) => {
  it("ізоляція: той самий id у двох користувачів не перетинається", async () => {
    const db = new FakeDb();
    await run(db, s, s.row("x", U2, "theirs"), "insert", U2, at(50));
    const theirs = db.rows(s.table)[0]!;

    // Свої мітки СТАРІШІ за чужий рядок: чужий updated_at не має давати lww_conflict.
    await expect(
      run(db, s, s.row("x", U1, "a"), "insert", U1, at(1)),
    ).resolves.toEqual({ status: "applied" });
    await expect(
      run(db, s, s.row("x", U1, "b"), "update", U1, at(2)),
    ).resolves.toEqual({ status: "applied" });
    await expect(
      run(db, s, s.row("x", U1, "b"), "delete", U1, at(3)),
    ).resolves.toEqual({ status: "applied" });

    expect(db.rows(s.table).find((r) => r["user_id"] === U2)).toEqual(theirs);
    expect(visible(db, s, U1, "x")).toBe("DEAD");
  });

  it("ретракція чужого id без власного рядка: not_found, чужий рядок цілий", async () => {
    const db = new FakeDb();
    await run(db, s, s.row("x", U2, "theirs"), "insert", U2, at(1));
    const before = db.rows(s.table);
    await expect(
      run(db, s, s.row("x", U1, "z"), "delete", U1, at(9)),
    ).resolves.toEqual({ status: "rejected", reason: "not_found" });
    expect(db.rows(s.table)).toEqual(before);
  });

  it("повтор того самого оп-а x100: стан незмінний, повтори = lww_conflict", async () => {
    const db = new FakeDb();
    const row = s.row("x", U1, "a");
    await expect(run(db, s, row, "insert", U1, at(1))).resolves.toEqual({
      status: "applied",
    });
    const state = db.rows(s.table);
    for (let i = 0; i < 100; i++) {
      await expect(run(db, s, row, "insert", U1, at(1))).resolves.toEqual({
        status: "rejected",
        reason: "lww_conflict",
      });
    }
    expect(db.rows(s.table)).toEqual(state);
  });

  it("властивість: після першої вставки будь-який порядок update/delete збігається до оп-а з найбільшим ts", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }).chain((dels) =>
          fc
            .shuffledSubarray(
              dels.map((_, i) => i),
              { minLength: dels.length, maxLength: dels.length },
            )
            .map((perm) => ({ dels, perm })),
        ),
        async ({ dels, perm }) => {
          const db = new FakeDb();
          await run(db, s, s.row("x", U1, "t-0"), "insert", U1, at(0));
          for (const i of perm) {
            const ts = at(i + 1);
            await run(
              db,
              s,
              s.row("x", U1, `t${i}`),
              dels[i] ? "delete" : "update",
              U1,
              ts,
            );
          }
          const last = dels.length - 1;
          expect(visible(db, s, U1, "x")).toBe(
            dels[last] ? "DEAD" : `t${last}`,
          );
        },
      ),
      FC,
    );
  });

  it("надгробок: новіший update воскрешає, старіший лишає мертвим", async () => {
    const db = new FakeDb();
    await run(db, s, s.row("x", U1, "a"), "insert", U1, at(1));
    await run(db, s, s.row("x", U1, "a"), "delete", U1, at(10));
    await expect(
      run(db, s, s.row("x", U1, "old"), "update", U1, at(5)),
    ).resolves.toEqual({ status: "rejected", reason: "lww_conflict" });
    expect(visible(db, s, U1, "x")).toBe("DEAD");
    await run(db, s, s.row("x", U1, "back"), "update", U1, at(11));
    expect(visible(db, s, U1, "x")).toBe("back");
  });

  // Відомий розрив: ретракція, що випередила вставку, - термінальний not_found,
  // а пізніша вставка лишається живою навіть із меншою міткою за ретракцію.
  it("ретракція раніше за вставку губиться (порядок міняє підсумок)", async () => {
    const a = new FakeDb();
    await run(a, s, s.row("x", U1, "v"), "insert", U1, at(1));
    await run(a, s, s.row("x", U1, "v"), "delete", U1, at(2));
    const b = new FakeDb();
    await expect(
      run(b, s, s.row("x", U1, "v"), "delete", U1, at(2)),
    ).resolves.toEqual({ status: "rejected", reason: "not_found" });
    await run(b, s, s.row("x", U1, "v"), "insert", U1, at(1));
    expect([visible(a, s, U1, "x"), visible(b, s, U1, "x")]).toEqual([
      "DEAD",
      "v",
    ]);
  });

  // Рівна мітка: другий програє lww_conflict, тож переможця вирішує порядок
  // прильоту. Детермінований тайбрейк (напр. за вмістом чи id пристрою) це
  // продуктове рішення; до нього інваріант збіжності порушено.
  it.fails(
    "рівні мітки двох пристроїв збігаються незалежно від порядку",
    async () => {
      const final = async (order: string[]) => {
        const db = new FakeDb();
        await run(db, s, s.row("x", U1, "base"), "insert", U1, at(0));
        for (const tag of order) {
          await run(db, s, s.row("x", U1, tag), "update", U1, at(5));
        }
        return visible(db, s, U1, "x");
      };
      expect(await final(["a", "b"])).toBe(await final(["b", "a"]));
    },
  );

  it("мітки 1970 і максимальна дата не кидають; не більше двох запитів на оп", async () => {
    const db = new FakeDb();
    for (const [id, ts] of [
      ["a", new Date(0)],
      ["b", new Date(8.64e15)],
    ] as const) {
      const before = db.queryCount;
      await expect(
        run(db, s, s.row(id, U1, "v"), "insert", U1, ts),
      ).resolves.toEqual({ status: "applied" });
      expect(db.queryCount - before).toBeLessThanOrEqual(2);
    }
    await expect(
      run(db, s, s.row("a", U1, "now"), "update", U1, at(1)),
    ).resolves.toEqual({ status: "applied" });
  });
});

describe.each([...LWW, ...APPEND])("межі вводу $name", (s) => {
  it("id довжиною ROW_ID_MAX_LEN+1 відхиляється до SQL, ROW_ID_MAX_LEN проходить", async () => {
    const db = new FakeDb();
    await expect(
      run(
        db,
        s,
        s.row("я".repeat(ROW_ID_MAX_LEN + 1), U1, "a"),
        "insert",
        U1,
        at(1),
      ),
    ).resolves.toEqual({ status: "rejected", reason: "text_too_long" });
    expect(db.queryCount).toBe(0);
    await expect(
      run(
        db,
        s,
        s.row("я".repeat(ROW_ID_MAX_LEN), U1, "a"),
        "insert",
        U1,
        at(1),
      ),
    ).resolves.toEqual({ status: "applied" });
  });

  it.each([
    ["id число", 5],
    ["id масив", ["x"]],
    ["id обʼєкт", {}],
    ["id порожній", ""],
  ])("%s -> missing_id без SQL і без throw", async (_n, id) => {
    const db = new FakeDb();
    await expect(
      run(db, s, { ...s.row("x", U1, "a"), id }, "insert", U1, at(1)),
    ).resolves.toEqual({ status: "rejected", reason: "missing_id" });
    expect(db.queryCount).toBe(0);
  });

  it.each([undefined, null, "", U2, 7, { a: 1 }])(
    "user_id у тілі = %j не приймається: сесійний користувач не підмінюється",
    async (uid) => {
      const db = new FakeDb();
      for (const kind of ["insert", "update", "delete"] as const) {
        const res = await run(
          db,
          s,
          { ...s.row("x", U1, "a"), user_id: uid },
          kind,
          U1,
          at(1),
        );
        expect(res.status).toBe("rejected");
      }
      expect(db.queryCount).toBe(0);
    },
  );

  it("id з керівними символами й __proto__ у рядку лишається звичайним рядком", async () => {
    const db = new FakeDb();
    const row = Object.assign(
      JSON.parse('{"__proto__":{"user_id":"user-2"}}') as Row,
      s.row("a\n\t‮\\'\";--", U1, "a"),
    );
    await expect(run(db, s, row, "insert", U1, at(1))).resolves.toEqual({
      status: "applied",
    });
    expect(db.rows(s.table).map((r) => r["user_id"])).toEqual([U1]);
  });
});
describe("nutrition_plans", () => {
  const plan = (over: Row = {}): Row => ({
    user_id: U1,
    kind: "day",
    plan_key: "2026-07-25",
    data_json: '{"plan":null}',
    ...over,
  });
  const put = (db: FakeDb, row: Row, user = U1, ts = at(1)) =>
    applyNutritionPlans(db.client(), op("nutrition_plans", row), user, ts);

  it("ізоляція за (user_id, kind): чужий план не блокує і не перезаписується", async () => {
    const db = new FakeDb();
    await put(db, plan({ user_id: U2 }), U2, at(50));
    const theirs = db.rows("nutrition_plans")[0]!;
    await expect(put(db, plan(), U1, at(1))).resolves.toEqual({
      status: "applied",
    });
    expect(db.rows("nutrition_plans").find((r) => r["user_id"] === U2)).toEqual(
      theirs,
    );
  });

  it.each([
    "2026-02-30",
    "2025-02-29",
    "2026-13-01",
    "2026-04-31",
    "0000-00-00",
    "2026-1-5",
    " 2026-02-01",
    "2026-02-01\n",
    "２０２６-０２-０１",
    "2026-02-01T00:00:00Z",
  ])("plan_key %j -> missing_date_key без SQL", async (plan_key) => {
    const db = new FakeDb();
    await expect(put(db, plan({ plan_key }))).resolves.toEqual({
      status: "rejected",
      reason: "missing_date_key",
    });
    expect(db.queryCount).toBe(0);
  });

  it("високосний день і NULL plan_key проходять", async () => {
    const db = new FakeDb();
    await expect(put(db, plan({ plan_key: "2024-02-29" }))).resolves.toEqual({
      status: "applied",
    });
    await expect(
      put(db, plan({ kind: "week", plan_key: null })),
    ).resolves.toEqual({ status: "applied" });
  });

  it.each(["__proto__", "constructor", "Day", "", 1, null])(
    "kind %j -> missing_id",
    async (kind) => {
      const db = new FakeDb();
      await expect(put(db, plan({ kind }))).resolves.toEqual({
        status: "rejected",
        reason: "missing_id",
      });
      expect(db.queryCount).toBe(0);
    },
  );
});

describe("nutrition_water_log", () => {
  const water = (db: FakeDb, row: Row, ts: Date, user = U1) =>
    applyNutritionWaterLog(
      db.client(),
      op("nutrition_water_log", {
        user_id: user,
        date_key: "2026-07-25",
        ...row,
      }),
      user,
      ts,
    );
  const volume = (db: FakeDb) =>
    db.rows("nutrition_water_log")[0]!["volume_ml"];

  it.each([
    "2026-02-30",
    "garbage",
    "2026-7-5",
    "x".repeat(5000),
    "2026-07-25\n",
  ])(
    "date_key %j відхиляється до SQL (БД перевіряє лише форму)",
    async (date_key) => {
      const db = new FakeDb();
      await expect(
        water(db, { date_key, volume_ml: 100 }, at(1)),
      ).resolves.toEqual({
        status: "rejected",
        reason: "missing_date_key",
      });
      expect(db.queryCount).toBe(0);
    },
  );

  it.each([0, 1.5, "5", 10_001, -10_001, NaN, {}, [1], true])(
    "delta_ml %j -> invalid_delta",
    async (delta_ml) => {
      const db = new FakeDb();
      const res = await water(db, { delta_ml }, at(1));
      expect(res).toEqual({ status: "rejected", reason: "invalid_delta" });
      expect(db.queryCount).toBe(0);
    },
  );

  it("властивість: після абсолютного set дельти без вдаряння в стелю комутують", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: -100, max: 100 }), { maxLength: 15 }),
        fc.nat(1000),
        async (deltas, seed) => {
          const order = deltas
            .map((d, i) => [d, (i * 7919 + seed) % 97] as const)
            .sort((a, b) => a[1] - b[1])
            .map(([d]) => d);
          for (const seq of [deltas, order]) {
            const db = new FakeDb();
            await water(db, { volume_ml: 5000 }, at(0));
            let t = 1;
            for (const d of seq) {
              if (d !== 0) await water(db, { delta_ml: d }, at(t++));
            }
            expect(volume(db)).toBe(5000 + deltas.reduce((a, b) => a + b, 0));
          }
        },
      ),
      FC,
    );
  });

  it("стеля ламає комутативність дельт: це межа моделі, а не гарантія", async () => {
    const fold = async (seq: number[]) => {
      const db = new FakeDb();
      let t = 1;
      for (const d of seq) await water(db, { delta_ml: d }, at(t++));
      return volume(db);
    };
    expect(await fold([9000, 9000, -5000])).toBe(5000);
    expect(await fold([-5000, 9000, 9000])).toBe(10_000);
  });

  it("volume_ml із БД, що прийшов рядком, доходить до клієнта числом", async () => {
    const client = {
      query: async () => ({ rows: [{ volume_ml: "120" }], rowCount: 1 }),
    } as unknown as PoolClient;
    const res = await applyNutritionWaterLog(
      client,
      op("nutrition_water_log", {
        user_id: U1,
        date_key: "2026-07-25",
        delta_ml: 20,
      }),
      U1,
      at(1),
    );
    expect(res).toMatchObject({
      logRow: { volume_ml: 120 },
      followUp: { row: { volume_ml: 120 } },
    });
  });
});
