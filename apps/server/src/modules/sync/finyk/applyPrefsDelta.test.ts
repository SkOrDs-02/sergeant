import type { PoolClient } from "pg";
import { describe, expect, it } from "vitest";

import type { SyncV2Op } from "../../../http/schemas.js";
import { applyFinykPrefs } from "./applySync.js";

interface Q {
  sql: string;
  params: unknown[];
}

class FakeClient {
  readonly queries: Q[] = [];
  constructor(private readonly selectRow: Record<string, unknown> | null) {}
  async query(sql: string, params: unknown[] = []) {
    this.queries.push({ sql, params });
    if (/^\s*SELECT\b/i.test(sql)) {
      return { rows: this.selectRow ? [this.selectRow] : [] };
    }
    return { rows: [] };
  }
}

const op = (row: Record<string, unknown>): SyncV2Op =>
  ({ op: "update", table: "finyk_prefs", row }) as SyncV2Op;

const TS = new Date("2026-11-29T10:00:00.000Z");

describe("applyFinykPrefs з prefs_delta", () => {
  it("старіший оп НЕ дає lww_conflict: зливається у рядок і не відкочує updated_at", async () => {
    const fake = new FakeClient({
      prefs_json: { merchantRules: [], cashOnHand: null },
      monthly_plan_json: { income: 1 },
      show_balance: true,
      excluded_stat_tx_ids: ["a"],
      dismissed_recurring: [],
      updated_at: new Date("2026-11-29T10:05:00.000Z"),
    });
    const o = op({
      user_id: "u1",
      // повні колонки порожнього клієнта: сервер їх ігнорує
      prefs_json: '{"merchantRules":[]}',
      excluded_stat_tx_ids_json: "[]",
      prefs_delta: { v: 2, excluded: { add: ["b"], remove: [] } },
    });
    const r = await applyFinykPrefs(fake as unknown as PoolClient, o, "u1", TS);
    expect(r).toEqual({ status: "applied" });
    const upd = fake.queries[fake.queries.length - 1]!;
    expect(upd.sql).toContain("GREATEST(updated_at, $6)");
    expect(JSON.parse(upd.params[3] as string)).toEqual(["a", "b"]);
    // план і тумблери з рядка не затерто повним знімком клієнта
    expect(JSON.parse(upd.params[1] as string)).toEqual({ income: 1 });
  });

  it("журнал отримує злитий повний знімок без _sync і ефективну дельту", async () => {
    const fake = new FakeClient(null);
    const row: Record<string, unknown> = {
      user_id: "u1",
      prefs_delta: {
        v: 2,
        scalars: { showBalance: false },
        excluded: { add: ["x"], remove: [] },
      },
    };
    await applyFinykPrefs(fake as unknown as PoolClient, op(row), "u1", TS);
    const ins = fake.queries[fake.queries.length - 1]!;
    expect(ins.sql).toContain("INSERT INTO finyk_prefs");
    expect(row["prefs_json"]).not.toContain("_sync");
    expect(row["show_balance"]).toBe(0);
    expect(row["excluded_stat_tx_ids_json"]).toBe('["x"]');
    expect(row["prefs_delta"]).toEqual({
      v: 2,
      scalars: { showBalance: false },
      excluded: { add: ["x"], remove: [] },
    });
  });

  it("delete і чужий user_id відхиляються до злиття", async () => {
    const fake = new FakeClient(null);
    await expect(
      applyFinykPrefs(
        fake as unknown as PoolClient,
        { op: "delete", table: "finyk_prefs", row: {} } as SyncV2Op,
        "u1",
        TS,
      ),
    ).resolves.toEqual({ status: "rejected", reason: "delete_not_supported" });
    await expect(
      applyFinykPrefs(
        fake as unknown as PoolClient,
        op({ user_id: "u2", prefs_delta: { v: 2 } }),
        "u1",
        TS,
      ),
    ).resolves.toEqual({ status: "rejected", reason: "user_id_mismatch" });
    expect(fake.queries).toHaveLength(0);
  });

  it("повний знімок старого клієнта без prefs_delta: рядковий LWW, як раніше", async () => {
    const fake = new FakeClient({
      prefs_json: {},
      updated_at: new Date("2026-11-29T10:05:00.000Z"),
    });
    await expect(
      applyFinykPrefs(
        fake as unknown as PoolClient,
        op({ user_id: "u1", prefs_json: { merchantRules: [] } }),
        "u1",
        TS,
      ),
    ).resolves.toEqual({ status: "rejected", reason: "lww_conflict" });
  });

  it("повний знімок без дельти над рядком із мітками відхиляється client_outdated, нічого не пишеться", async () => {
    const fake = new FakeClient({
      prefs_json: { merchantRules: [], _sync: { floor: 0, ts: { "e:a": 5 } } },
      updated_at: new Date("2026-11-29T09:00:00.000Z"),
    });
    const o = op({ user_id: "u1", prefs_json: { merchantRules: [] } });
    const res = await applyFinykPrefs(
      fake as unknown as PoolClient,
      o,
      "u1",
      TS,
    );
    expect(res).toEqual({ status: "rejected", reason: "client_outdated" });
    // лише SELECT: жодного INSERT/UPDATE
    expect(fake.queries.every((q) => /^\s*SELECT\b/i.test(q.sql))).toBe(true);
  });

  it("повний знімок без дельти, рядок без міток: старий шлях (UPDATE)", async () => {
    const fake = new FakeClient({
      prefs_json: { merchantRules: [] },
      updated_at: new Date("2026-11-29T09:00:00.000Z"),
    });
    await applyFinykPrefs(
      fake as unknown as PoolClient,
      op({ user_id: "u1", prefs_json: { merchantRules: [] } }),
      "u1",
      TS,
    );
    expect(fake.queries[fake.queries.length - 1]!.sql).toContain(
      "UPDATE finyk_prefs",
    );
  });

  it("v2-дельта над рядком із мітками не зачеплена блокуванням", async () => {
    const fake = new FakeClient({
      prefs_json: { merchantRules: [], _sync: { floor: 0, ts: {} } },
      updated_at: new Date("2026-11-29T09:00:00.000Z"),
    });
    const res = await applyFinykPrefs(
      fake as unknown as PoolClient,
      op({
        user_id: "u1",
        prefs_delta: { v: 2, excluded: { add: ["b"], remove: [] } },
      }),
      "u1",
      TS,
    );
    expect(res).toEqual({ status: "applied" });
  });

  it("клієнтський `_sync` у знімку без міток на сервері відкидається", async () => {
    const fake = new FakeClient(null);
    const o = op({
      user_id: "u1",
      prefs_json: { merchantRules: [], _sync: { floor: 9e15, ts: {} } },
    });
    await applyFinykPrefs(fake as unknown as PoolClient, o, "u1", TS);
    const ins = fake.queries[fake.queries.length - 1]!;
    expect(String(ins.params[0] ?? ins.params[1])).not.toContain(
      "9000000000000000",
    );
    expect(JSON.stringify(o.row["prefs_json"])).not.toContain("_sync");
  });
});
