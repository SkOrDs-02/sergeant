import type { PoolClient } from "pg";
import { describe, expect, it } from "vitest";

import type { SyncV2Op } from "../../../http/schemas.js";
import { applyNutritionPrefs } from "./applyPrefs.js";

/**
 * data-04: поле-рівневе злиття `nutrition_prefs.prefs_json`.
 *
 * Фейковий клієнт записує SQL і віддає заздалегідь підготовлені рядки:
 * перший SELECT (існуючий рядок) і RETURNING злитого UPDATE. Саме злиття
 * (`prefs_json || $1`) виконує Postgres, тому тут перевіряємо форму SQL,
 * параметри, LWW-відмову і те, що в журнал піде ПОВНИЙ знімок.
 */

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

class FakeClient {
  readonly queries: RecordedQuery[] = [];
  constructor(
    private readonly existing: {
      updated_at: Date;
      prefs_json?: unknown;
      prefs_key_ts?: unknown;
      key_ts_valid?: boolean | null;
      active_pantry_id?: string | null;
    } | null,
    private readonly updateReturning: unknown[] = [],
  ) {}

  async query(sql: string, params: unknown[] = []) {
    this.queries.push({ sql, params });
    if (/^\s*SELECT\b/i.test(sql)) {
      return {
        rows: this.existing ? [{ user_id: "u1", ...this.existing }] : [],
      };
    }
    if (/RETURNING prefs_json/i.test(sql)) {
      return {
        rows: this.updateReturning,
        rowCount: this.updateReturning.length,
      };
    }
    return { rows: [], rowCount: 1 };
  }
}

const asClient = (f: FakeClient) => f as unknown as PoolClient;
const TS = new Date("2026-10-20T10:00:00.000Z");
const OLDER = new Date("2026-10-20T09:00:00.000Z");

function op(row: Record<string, unknown>): SyncV2Op {
  return { op: "update", table: "nutrition_prefs", row } as SyncV2Op;
}

describe("applyNutritionPrefs: prefs_merge (data-04)", () => {
  it("без прапорця лишає повну заміну (зворотна сумісність)", async () => {
    const fake = new FakeClient({ updated_at: OLDER });
    const o = op({ user_id: "u1", prefs_json: '{"waterGoalMl":2000}' });

    const res = await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    expect(res).toEqual({ status: "applied" });
    expect(res).not.toHaveProperty("followUp");

    const upd = fake.queries[fake.queries.length - 1]!;
    expect(upd.sql).toContain("SET prefs_json       = $1::jsonb");
    expect(upd.sql).not.toContain("||");
    expect(upd.params[0]).toBe('{"waterGoalMl":2000}');
    // Рядок не переписується: журнал бачить те, що прислав клієнт.
    expect(o.row["prefs_json"]).toBe('{"waterGoalMl":2000}');
  });

  it("з прапорцем накладає патч через || і кладе в журнал повний знімок", async () => {
    const full = {
      waterGoalMl: 2750,
      mealTemplates: [{ id: "t1" }],
      goal: "balanced",
    };
    const fake = new FakeClient({ updated_at: OLDER }, [{ prefs_json: full }]);
    const o = op({
      user_id: "u1",
      prefs_json: { waterGoalMl: 2750 },
      prefs_merge: true,
    });

    const res = await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    // Злиття: автор отримує злитий стан follow-up-ом (srv:-оп у журналі).
    expect(res).toEqual({
      status: "applied",
      followUp: {
        table: "nutrition_prefs",
        pk: { user_id: "u1" },
        row: {
          user_id: "u1",
          prefs_json: JSON.stringify(full),
          active_pantry_id: null,
        },
      },
    });

    const upd = fake.queries[fake.queries.length - 1]!;
    expect(upd.sql).toContain("prefs_json || $1::jsonb");
    expect(upd.params[0]).toBe('{"waterGoalMl":2750}');
    // Без active_pantry_id у рядку серверне значення зберігається.
    expect(upd.sql).toContain("CASE WHEN $5::boolean");
    expect(upd.params[4]).toBe(false);

    // AI-DANGER: журнал/pull отримують злитий знімок без прапорця.
    expect(JSON.parse(o.row["prefs_json"] as string)).toEqual(full);
    expect(o.row).not.toHaveProperty("prefs_merge");
  });

  it("явний active_pantry_id у патчі перезаписується", async () => {
    const fake = new FakeClient({ updated_at: OLDER }, [
      { prefs_json: {}, active_pantry_id: "home" },
    ]);
    const o = op({
      user_id: "u1",
      prefs_json: "{}",
      active_pantry_id: "home",
      prefs_merge: true,
    });
    const res = await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    expect(res).toMatchObject({
      followUp: { row: { active_pantry_id: "home" } },
    });
    const upd = fake.queries[fake.queries.length - 1]!;
    expect(upd.params[1]).toBe("home");
    expect(upd.params[4]).toBe(true);
  });

  it("pantry програв новішій мітці: журнал і follow-up несуть серверне значення", async () => {
    const fake = new FakeClient(
      {
        updated_at: new Date(TS.getTime() + 5000),
        prefs_json: { a: 0 },
        prefs_key_ts: { a: 1, "@active_pantry_id": TS.getTime() + 5000 },
        key_ts_valid: true,
        active_pantry_id: "home",
      },
      [{ prefs_json: { a: 1 }, active_pantry_id: "home" }],
    );
    const o = op({
      user_id: "u1",
      prefs_json: { a: 1 },
      active_pantry_id: "work",
      prefs_merge: true,
    });
    const res = await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    const upd = fake.queries[fake.queries.length - 1]!;
    expect(upd.params[4]).toBe(false); // pantry відхилено
    expect(o.row["active_pantry_id"]).toBe("home");
    expect(res).toMatchObject({
      status: "applied",
      followUp: { row: { active_pantry_id: "home" } },
    });
  });

  it("зарезервований ключ мітки pantry у патчі відкидається: pantry змінюється, ключ не потрапляє в prefs_json", async () => {
    const fake = new FakeClient(
      {
        updated_at: OLDER,
        prefs_json: { a: 1 },
        prefs_key_ts: { a: 1, "@active_pantry_id": TS.getTime() - 1000 },
        key_ts_valid: true,
        active_pantry_id: "home",
      },
      [
        {
          prefs_json: { a: 1, recipePantryMode: "only" },
          active_pantry_id: "work",
        },
      ],
    );
    const o = op({
      user_id: "u1",
      prefs_json: { "@active_pantry_id": "x", recipePantryMode: "only" },
      prefs_merge: true,
      active_pantry_id: "work",
    });

    const res = await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    expect(res).toMatchObject({ status: "applied" });

    const upd = fake.queries[fake.queries.length - 1]!;
    expect(upd.params[0]).toBe('{"recipePantryMode":"only"}');
    expect(upd.params[4]).toBe(true); // pantryOk
    const keyTs = JSON.parse(upd.params[5] as string) as Record<string, number>;
    expect(keyTs["@active_pantry_id"]).toBe(TS.getTime());
    expect(keyTs["recipePantryMode"]).toBe(TS.getTime());
    expect(String(o.row["prefs_json"])).not.toContain("@active_pantry_id");
  });

  it("повна заміна відкидає зарезервований ключ мітки pantry із blob-а", async () => {
    const fake = new FakeClient({ updated_at: OLDER });
    const o = op({
      user_id: "u1",
      prefs_json: '{"@active_pantry_id":"x","waterGoalMl":2000}',
    });
    await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    const upd = fake.queries[fake.queries.length - 1]!;
    expect(upd.params[0]).toBe('{"waterGoalMl":2000}');
    expect(o.row["prefs_json"]).toBe('{"waterGoalMl":2000}');
  });

  it("повна заміна без рядка: журнал теж без зарезервованого ключа", async () => {
    const fake = new FakeClient(null);
    const o = op({
      user_id: "u1",
      prefs_json: '{"@active_pantry_id":"x","waterGoalMl":2000}',
    });
    await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    expect(o.row["prefs_json"]).toBe('{"waterGoalMl":2000}');
  });

  it("повна заміна без зарезервованого ключа лишає рядок журналу як є", async () => {
    const fake = new FakeClient({ updated_at: OLDER });
    const raw = '{"waterGoalMl":2000}';
    const o = op({ user_id: "u1", prefs_json: raw });
    await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    expect(o.row["prefs_json"]).toBe(raw);
  });

  it("без ключа active_pantry_id у патчі журнал його не отримує", async () => {
    const fake = new FakeClient({ updated_at: OLDER }, [
      { prefs_json: { a: 1 }, active_pantry_id: "home" },
    ]);
    const o = op({ user_id: "u1", prefs_json: { a: 1 }, prefs_merge: true });
    await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    expect(o.row).not.toHaveProperty("active_pantry_id");
  });

  it("LWW: патч, у якого програли всі ключі, відхиляється, нічого не пишеться", async () => {
    const fake = new FakeClient({ updated_at: TS, prefs_json: { a: 0 } });
    const o = op({ user_id: "u1", prefs_json: { a: 1 }, prefs_merge: true });
    await expect(
      applyNutritionPrefs(asClient(fake), o, "u1", OLDER),
    ).resolves.toEqual({ status: "rejected", reason: "lww_conflict" });
    expect(fake.queries).toHaveLength(1);
  });

  it("LWW у гонці: UPDATE не зачепив рядок (RETURNING порожній)", async () => {
    const fake = new FakeClient({ updated_at: OLDER }, []);
    const o = op({ user_id: "u1", prefs_json: { a: 1 }, prefs_merge: true });
    await expect(
      applyNutritionPrefs(asClient(fake), o, "u1", TS),
    ).resolves.toEqual({ status: "rejected", reason: "lww_conflict" });
    expect(o.row["prefs_merge"]).toBe(true);
  });

  it.each([
    ["масив", "[1,2]"],
    ["скаляр", "5"],
    ["сміття", "{oops"],
    ["null", null],
  ])("відхиляє непридатний патч: %s", async (_n, prefsJson) => {
    const fake = new FakeClient({ updated_at: OLDER });
    const o = op({ user_id: "u1", prefs_json: prefsJson, prefs_merge: true });
    await expect(
      applyNutritionPrefs(asClient(fake), o, "u1", TS),
    ).resolves.toEqual({ status: "rejected", reason: "invalid_prefs_patch" });
    expect(fake.queries).toHaveLength(0);
  });

  it("FULL-20261126-NUTR-1: першого рядка немає, патч створює його, а журнал бачить повний знімок", async () => {
    const fake = new FakeClient(null);
    const o = op({
      user_id: "u1",
      prefs_json: { dailyTargetKcal: 1800 },
      active_pantry_id: "home",
      prefs_merge: true,
    });
    const res = await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    expect(res).toEqual({ status: "applied" });
    expect(res).not.toHaveProperty("followUp");
    const ins = fake.queries[fake.queries.length - 1]!;
    expect(ins.sql).toContain("INSERT INTO nutrition_prefs");
    expect(ins.params[1]).toBe('{"dailyTargetKcal":1800}');
    expect(ins.params[2]).toBe("home");
    expect(o.row["prefs_json"]).toBe('{"dailyTargetKcal":1800}');
    expect(o.row).not.toHaveProperty("prefs_merge");
  });

  it("патч без рядка, але з непридатним JSON, відхиляється до SQL", async () => {
    const fake = new FakeClient(null);
    const o = op({ user_id: "u1", prefs_json: "[1]", prefs_merge: true });
    await expect(
      applyNutritionPrefs(asClient(fake), o, "u1", TS),
    ).resolves.toEqual({ status: "rejected", reason: "invalid_prefs_patch" });
    expect(fake.queries).toHaveLength(0);
  });

  it("першого рядка немає: повний знімок вставляється як є", async () => {
    const fake = new FakeClient(null);
    const o = op({ user_id: "u1", prefs_json: { waterGoalMl: 2500 } });
    const res = await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    expect(res).toEqual({ status: "applied" });
    expect(res).not.toHaveProperty("followUp");
    const ins = fake.queries[fake.queries.length - 1]!;
    expect(ins.sql).toContain("INSERT INTO nutrition_prefs");
    expect(ins.params[1]).toBe('{"waterGoalMl":2500}');
  });

  it("чужий user_id відхиляється до будь-якого SQL", async () => {
    const fake = new FakeClient(null);
    const o = op({ user_id: "other", prefs_json: {}, prefs_merge: true });
    await expect(
      applyNutritionPrefs(asClient(fake), o, "u1", TS),
    ).resolves.toEqual({ status: "rejected", reason: "user_id_mismatch" });
    expect(fake.queries).toHaveLength(0);
  });
});

describe("applyNutritionPrefs: LWW по ключах (міграція 181)", () => {
  const T_OLD = TS.getTime() - 3_600_000; // OLDER
  const lastUpdate = (f: FakeClient) => f.queries[f.queries.length - 1]!;

  it("SELECT блокує рядок (FOR UPDATE) і читає карту та узгодженість", async () => {
    const fake = new FakeClient({ updated_at: OLDER }, [{ prefs_json: {} }]);
    const o = op({ user_id: "u1", prefs_json: { a: 1 }, prefs_merge: true });
    await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    const sel = fake.queries[0]!.sql;
    expect(sel).toMatch(/FOR UPDATE/);
    expect(sel).toContain("prefs_key_ts");
    expect(sel).toContain("prefs_key_ts_at = updated_at");
  });

  it("частковий вердикт: ключ із новішою міткою відхиляється, решта приймається", async () => {
    const fake = new FakeClient(
      {
        updated_at: new Date(TS.getTime() + 5000),
        prefs_json: { tech: ["x"], kcal: null },
        prefs_key_ts: { tech: TS.getTime() + 5000, kcal: T_OLD },
        key_ts_valid: true,
      },
      [{ prefs_json: { tech: ["x"], kcal: 2100 } }],
    );
    const o = op({
      user_id: "u1",
      prefs_json: { kcal: 2100, tech: ["y"] },
      prefs_merge: true,
    });
    const res = await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    expect(res).toMatchObject({ status: "applied", followUp: {} });
    const upd = lastUpdate(fake);
    expect(upd.params[0]).toBe('{"kcal":2100}');
    const keyTs = JSON.parse(upd.params[5] as string);
    expect(keyTs.kcal).toBe(TS.getTime());
    expect(keyTs.tech).toBe(TS.getTime() + 5000);
  });

  it("усі ключі програли: lww_conflict без запису", async () => {
    const fake = new FakeClient({
      updated_at: TS,
      prefs_json: { a: 1 },
      prefs_key_ts: { a: TS.getTime() },
      key_ts_valid: true,
    });
    const o = op({ user_id: "u1", prefs_json: { a: 2 }, prefs_merge: true });
    // рівна мітка: відхилено (строге порівняння)
    await expect(
      applyNutritionPrefs(asClient(fake), o, "u1", TS),
    ).resolves.toEqual({ status: "rejected", reason: "lww_conflict" });
    expect(fake.queries).toHaveLength(1);
  });

  it("матеріалізація: недійсна карта дає всім ключам мітку updated_at", async () => {
    const fake = new FakeClient(
      {
        updated_at: TS,
        prefs_json: { a: 1, b: 2 },
        prefs_key_ts: { a: 1 },
        key_ts_valid: false,
      },
      [{ prefs_json: { a: 1, b: 2, c: 3 } }],
    );
    const o = op({
      user_id: "u1",
      prefs_json: { a: 9, c: 3 },
      prefs_merge: true,
    });
    // мітка оп-а OLDER < updated_at: a відхилено, c (немає в рядку) прийнято
    await applyNutritionPrefs(asClient(fake), o, "u1", OLDER);
    const upd = lastUpdate(fake);
    expect(upd.params[0]).toBe('{"c":3}');
    const keyTs = JSON.parse(upd.params[5] as string);
    expect(keyTs).toEqual({
      a: TS.getTime(),
      b: TS.getTime(),
      "@active_pantry_id": TS.getTime(),
      c: OLDER.getTime(),
    });
  });

  it("злиття піднімає updated_at лише через GREATEST", async () => {
    const fake = new FakeClient({ updated_at: TS, prefs_json: {} }, [
      { prefs_json: { a: 1 } },
    ]);
    const o = op({ user_id: "u1", prefs_json: { a: 1 }, prefs_merge: true });
    await applyNutritionPrefs(asClient(fake), o, "u1", OLDER);
    const sql = lastUpdate(fake).sql;
    expect(sql).toContain("updated_at       = GREATEST(updated_at, $3)");
    expect(sql).toContain("prefs_key_ts_at  = GREATEST(updated_at, $3)");
  });

  it("повна заміна: мітка clientMs для ключів blob-а і старої карти", async () => {
    const fake = new FakeClient({
      updated_at: OLDER,
      prefs_json: { old: 1 },
      prefs_key_ts: { gone: 1 },
      key_ts_valid: true,
    });
    const o = op({ user_id: "u1", prefs_json: '{"n":1}' });
    await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    const upd = lastUpdate(fake);
    expect(JSON.parse(upd.params[4] as string)).toEqual({
      n: TS.getTime(),
      gone: TS.getTime(),
      "@active_pantry_id": TS.getTime(),
    });
  });

  it("вставка проставляє карту й prefs_key_ts_at", async () => {
    const fake = new FakeClient(null);
    const o = op({
      user_id: "u1",
      prefs_json: { a: 1 },
      prefs_merge: true,
    });
    await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    const ins = lastUpdate(fake);
    expect(ins.sql).toContain("prefs_key_ts_at");
    expect(JSON.parse(ins.params[4] as string)).toEqual({
      a: TS.getTime(),
      "@active_pantry_id": TS.getTime(),
    });
  });
  it("ключі constructor / __proto__ / toString у патчі застосовуються і мають мітки", async () => {
    const fake = new FakeClient(
      { updated_at: OLDER, prefs_json: {}, key_ts_valid: false },
      [{ prefs_json: { ok: 1 } }],
    );
    const o = op({
      user_id: "u1",
      prefs_json:
        '{"constructor":1,"__proto__":2,"toString":3,"hasOwnProperty":4}',
      prefs_merge: true,
    });
    const res = await applyNutritionPrefs(asClient(fake), o, "u1", TS);
    expect(res.status).toBe("applied");
    const upd = lastUpdate(fake);
    const accepted = JSON.parse(upd.params[0] as string) as Record<
      string,
      unknown
    >;
    for (const k of [
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
    ]) {
      expect(Object.hasOwn(accepted, k)).toBe(true);
    }
    expect(accepted["constructor"]).toBe(1);
    expect(accepted["toString"]).toBe(3);
    const stamps = JSON.parse(upd.params[5] as string) as Record<
      string,
      number
    >;
    for (const k of [
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
    ]) {
      expect(Object.hasOwn(stamps, k)).toBe(true);
      expect(stamps[k]).toBe(TS.getTime());
    }
  });
});
