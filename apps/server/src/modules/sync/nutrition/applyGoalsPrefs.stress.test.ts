import fc from "fast-check";
import type { PoolClient } from "pg";
import { describe, expect, it } from "vitest";

import type { SyncV2Op } from "../../../http/schemas.js";
import { applyNutritionGoalPeriods } from "./applySyncGoals.js";
import { applyNutritionPrefs } from "./applyPrefs.js";
import { FakeDb, type Row } from "./__tests__/stressFakeDb.js";

/**
 * Стрес-тести журналу цілей КБЖВ (`FakeDb`) і злиття prefs (рукописна модель
 * одного рядка `nutrition_prefs` нижче). Ця модель повторює лише три SQL з
 * `applyPrefs.ts`: `SELECT ... FOR UPDATE`, `INSERT`, `UPDATE` (повна заміна
 * з `updated_at < $3` і злиття з `RETURNING`; `prefs_json || $1` це
 * поверхневе обʼєднання верхніх ключів, `updated_at` піднімається GREATEST).
 * Справжні jsonb-операції й блокування в ній не перевіряються.
 */

const U1 = "user-1";
const TS = new Date("2026-07-25T08:00:00.000Z");
const at = (sec: number) => new Date(TS.getTime() + sec * 1000);
const FC = { seed: 20261215, numRuns: 150 } as const;

function gop(row: Row, kind: SyncV2Op["op"] = "insert"): SyncV2Op {
  return {
    op: kind,
    table: "nutrition_goal_periods",
    row,
    client_ts: "x",
    idempotency_key: "k",
  } as unknown as SyncV2Op;
}

const goal = (n: number, over: Row = {}): Row => ({
  id: `gp-${n}`,
  user_id: U1,
  effective_from: "2026-07-25",
  kcal: 1800 + n,
  protein_g: 140,
  origin: "manual",
  ...over,
});

const putGoal = (db: FakeDb, row: Row, kind: SyncV2Op["op"] = "insert") =>
  applyNutritionGoalPeriods(db.client(), gop(row, kind), U1, TS);

describe("журнал цілей: періоди", () => {
  it("періоди з однаковим effective_from і різними id лишаються всі (вибір дня за резолвером)", async () => {
    const db = new FakeDb();
    for (let n = 0; n < 5; n++) {
      await expect(putGoal(db, goal(n))).resolves.toEqual({
        status: "applied",
      });
    }
    expect(db.rows("nutrition_goal_periods")).toHaveLength(5);
  });

  it("той самий id з іншим тілом: applied, але перше тіло лишається (DO NOTHING)", async () => {
    const db = new FakeDb();
    await putGoal(db, goal(1, { kcal: 1800 }));
    await expect(putGoal(db, goal(1, { kcal: 3000 }))).resolves.toEqual({
      status: "applied",
    });
    expect(db.rows("nutrition_goal_periods")[0]!["kcal"]).toBe(1800);
  });

  it("властивість: порядок і дублікати доставки не міняють таблицю", async () => {
    const base = new FakeDb();
    for (let n = 0; n < 5; n++) await putGoal(base, goal(n));
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray([0, 1, 2, 3, 4], { minLength: 5 }),
        fc.array(fc.integer({ min: 0, max: 4 }), { maxLength: 20 }),
        async (perm, dupes) => {
          const db = new FakeDb();
          for (const n of [...dupes, ...perm, ...dupes]) {
            await putGoal(db, goal(n));
          }
          expect(db.rows("nutrition_goal_periods")).toEqual(
            base.rows("nutrition_goal_periods"),
          );
        },
      ),
      FC,
    );
  });

  it("ретракція: лише tombstone, повторна вставка не воскрешає, чужий id not_found", async () => {
    const db = new FakeDb();
    await putGoal(db, goal(1));
    const [before] = db.rows("nutrition_goal_periods");
    await expect(putGoal(db, goal(1), "delete")).resolves.toEqual({
      status: "applied",
    });
    await putGoal(db, goal(1));
    expect(db.rows("nutrition_goal_periods")[0]).toEqual({
      ...before,
      deleted_at: TS,
      updated_at: TS,
    });
    await expect(putGoal(db, goal(9), "delete")).resolves.toEqual({
      status: "rejected",
      reason: "not_found",
    });
    await expect(putGoal(db, goal(1), "update")).resolves.toEqual({
      status: "rejected",
      reason: "append_only_violation",
    });
  });

  it.each([
    "2026-02-30",
    "2025-02-29",
    "2026-13-01",
    "2026-00-10",
    "2026-04-31",
    "0000-00-00",
    "9999-99-99",
    "2026-1-5",
    "２０２６-０２-０１",
    "2026-02-01\n",
    "2026-02-01T00:00:00.000Z",
  ])(
    "effective_from %j -> missing_date_key без SQL",
    async (effective_from) => {
      const db = new FakeDb();
      await expect(putGoal(db, goal(1, { effective_from }))).resolves.toEqual({
        status: "rejected",
        reason: "missing_date_key",
      });
      expect(db.queryCount).toBe(0);
    },
  );

  it.each(["2024-02-29", "2026-12-31", "1970-01-01"])(
    "реальний день %s приймається",
    async (effective_from) => {
      const db = new FakeDb();
      await expect(putGoal(db, goal(1, { effective_from }))).resolves.toEqual({
        status: "applied",
      });
    },
  );

  it.each([
    ["kcal", "1800.7", "invalid_kcal", false],
    ["kcal", -1, "invalid_kcal", true],
    ["kcal", 20_001, "invalid_kcal", true],
    ["kcal", "Infinity", "invalid_kcal", true],
    ["protein_g", "NaN", "invalid_protein_g", true],
    ["fat_g", 1001, "invalid_fat_g", true],
    ["carbs_g", {}, "invalid_carbs_g", true],
    ["water_ml", 10_001, "invalid_qty", true],
    ["water_ml", [5], "invalid_qty", true],
  ] as const)("%s=%j", async (field, value, reason, rejected) => {
    const db = new FakeDb();
    const res = await putGoal(db, goal(1, { [field]: value }));
    if (rejected) {
      expect(res).toEqual({ status: "rejected", reason });
      expect(db.queryCount).toBe(0);
    } else {
      // INTEGER-колонка: дріб Postgres відхилив би (22P02), тож тут floor.
      expect(res).toEqual({ status: "applied" });
      expect(db.rows("nutrition_goal_periods")[0]!["kcal"]).toBe(1800);
    }
  });

  it.each(["__proto__", "constructor", "toString", "MANUAL"])(
    "origin %j -> invalid_goal_origin",
    async (origin) => {
      const db = new FakeDb();
      await expect(putGoal(db, goal(1, { origin }))).resolves.toEqual({
        status: "rejected",
        reason: "invalid_goal_origin",
      });
    },
  );

  it("null-цілі зберігаються як NULL, нуль лишається нулем", async () => {
    const db = new FakeDb();
    await putGoal(
      db,
      goal(1, { kcal: null, protein_g: 0, water_ml: undefined }),
    );
    expect(db.rows("nutrition_goal_periods")[0]).toMatchObject({
      kcal: null,
      protein_g: 0,
      water_ml: null,
    });
  });
});

interface PrefsRow {
  prefs_json: unknown;
  prefs_key_ts: Record<string, number>;
  prefs_key_ts_at: Date;
  active_pantry_id: string | null;
  updated_at: Date;
}

/** Модель єдиного рядка `nutrition_prefs` (див. шапку файла). */
class PrefsDb {
  row: PrefsRow | null = null;

  client(): PoolClient {
    return this as unknown as PoolClient;
  }

  async query(sql: string, p: unknown[] = []) {
    if (/^\s*SELECT/i.test(sql)) {
      const r = this.row;
      return {
        rows: r
          ? [
              {
                ...r,
                key_ts_valid:
                  r.prefs_key_ts_at.getTime() === r.updated_at.getTime(),
              },
            ]
          : [],
      };
    }
    if (/^\s*INSERT/i.test(sql)) {
      this.row = {
        prefs_json: JSON.parse(p[1] as string),
        active_pantry_id: p[2] as string | null,
        updated_at: p[3] as Date,
        prefs_key_ts: JSON.parse(p[4] as string),
        prefs_key_ts_at: p[3] as Date,
      };
      return { rows: [], rowCount: 1 };
    }
    const r = this.row!;
    if (/RETURNING/i.test(sql)) {
      const patch = JSON.parse(p[0] as string) as Record<string, unknown>;
      const ts = p[2] as Date;
      r.prefs_json =
        r.prefs_json && typeof r.prefs_json === "object"
          ? { ...(r.prefs_json as object), ...patch }
          : patch;
      if (p[4] === true) r.active_pantry_id = p[1] as string | null;
      r.prefs_key_ts = JSON.parse(p[5] as string);
      r.updated_at = new Date(Math.max(r.updated_at.getTime(), ts.getTime()));
      r.prefs_key_ts_at = r.updated_at;
      return {
        rows: [
          { prefs_json: r.prefs_json, active_pantry_id: r.active_pantry_id },
        ],
        rowCount: 1,
      };
    }
    const ts = p[2] as Date;
    if (!(r.updated_at.getTime() < ts.getTime())) {
      return { rows: [], rowCount: 0 };
    }
    r.prefs_json = JSON.parse(p[0] as string);
    r.active_pantry_id = p[1] as string | null;
    r.updated_at = ts;
    r.prefs_key_ts = JSON.parse(p[4] as string);
    r.prefs_key_ts_at = ts;
    return { rows: [], rowCount: 1 };
  }
}

const patch = (blob: Record<string, unknown>, extra: Row = {}): SyncV2Op =>
  ({
    op: "update",
    table: "nutrition_prefs",
    row: { user_id: U1, prefs_json: blob, prefs_merge: true, ...extra },
  }) as unknown as SyncV2Op;

const KEYS = ["kcal", "water", "constructor", "toString", "theme"] as const;

describe("prefs: злиття патчів", () => {
  it("властивість: будь-який порядок патчів збігається до LWW по кожному ключу", async () => {
    const patches = fc
      .array(
        fc.record({
          keys: fc.subarray([...KEYS], { minLength: 1 }),
          val: fc.integer({ min: 0, max: 9 }),
        }),
        { minLength: 1, maxLength: 6 },
      )
      .chain((ps) =>
        fc
          .shuffledSubarray(
            ps.map((_, i) => i),
            { minLength: ps.length, maxLength: ps.length },
          )
          .map((perm) => ({ ps, perm })),
      );
    await fc.assert(
      fc.asyncProperty(patches, async ({ ps, perm }) => {
        const db = new PrefsDb();
        for (const i of perm) {
          const { keys, val } = ps[i]!;
          const blob = Object.fromEntries(keys.map((k) => [k, `${i}:${val}`]));
          await applyNutritionPrefs(db.client(), patch(blob), U1, at(i + 1));
        }
        const expected: Record<string, string> = {};
        ps.forEach(({ keys, val }, i) => {
          for (const k of keys) expected[k] = `${i}:${val}`;
        });
        expect(db.row!.prefs_json).toEqual(expected);
      }),
      FC,
    );
  });

  it("повтор патча з тією самою міткою: lww_conflict, стан незмінний", async () => {
    const db = new PrefsDb();
    await applyNutritionPrefs(db.client(), patch({ kcal: 1 }), U1, at(1));
    const snap = JSON.stringify(db.row);
    for (let i = 0; i < 20; i++) {
      await expect(
        applyNutritionPrefs(db.client(), patch({ kcal: 1 }), U1, at(1)),
      ).resolves.toEqual({ status: "rejected", reason: "lww_conflict" });
    }
    expect(JSON.stringify(db.row)).toBe(snap);
  });

  it("мітки ключів з БД рядками порівнюються як числа, не лексикографічно", async () => {
    const db = new PrefsDb();
    db.row = {
      prefs_json: { kcal: "db" },
      prefs_key_ts: { kcal: "1000" as unknown as number },
      prefs_key_ts_at: at(0),
      active_pantry_id: null,
      updated_at: at(0),
    };
    // 999 < 1000 числово, але "999" > "1000" як рядки.
    const res = await applyNutritionPrefs(
      db.client(),
      patch({ kcal: "client" }),
      U1,
      new Date(999),
    );
    expect(res).toEqual({ status: "rejected", reason: "lww_conflict" });
    expect(db.row.prefs_json).toEqual({ kcal: "db" });
  });

  it("не-обʼєктний prefs_json у патчі і сміття замість JSON відхиляються без запису", async () => {
    for (const blob of ["[1]", "5", "null", "{oops", "", [1]] as unknown[]) {
      const db = new PrefsDb();
      await expect(
        applyNutritionPrefs(
          db.client(),
          patch(blob as Record<string, unknown>),
          U1,
          at(1),
        ),
      ).resolves.toEqual({ status: "rejected", reason: "invalid_prefs_patch" });
      expect(db.row).toBeNull();
    }
  });

  // Перший запис рядка клює мітку `active_pantry_id` навіть коли патч її не
  // несе, тож старіший за нього патч з `active_pantry_id` програє за порядком
  // прильоту: [A@10 без pantry, B@5 з pantry] губить pantry B, а [B, A] його
  // зберігає. Ніхто pantry не скидав, тож це втрата наміру на гонці першого
  // запису. Виправлення (не клеїти мітку, коли ключа немає) міняє наявний
  // контракт "вставка проставляє карту" з applyPrefs.test.ts, тому it.fails.
  it.fails(
    "pantry зі старішою міткою не губиться через порядок першого запису",
    async () => {
      const run = async (order: Array<"A" | "B">) => {
        const db = new PrefsDb();
        for (const w of order) {
          await applyNutritionPrefs(
            db.client(),
            w === "A"
              ? patch({ kcal: 1 })
              : patch({ water: 1 }, { active_pantry_id: "p1" }),
            U1,
            w === "A" ? at(10) : at(5),
          );
        }
        return [db.row!.prefs_json, db.row!.active_pantry_id];
      };
      expect(await run(["A", "B"])).toEqual(await run(["B", "A"]));
    },
  );

  it("чужий user_id у тілі: нічого не пишеться, не створюється рядок", async () => {
    const db = new PrefsDb();
    const o = patch({ kcal: 1 }, { user_id: "user-2" });
    await expect(
      applyNutritionPrefs(db.client(), o, U1, at(1)),
    ).resolves.toEqual({ status: "rejected", reason: "user_id_mismatch" });
    expect(db.row).toBeNull();
  });
});
