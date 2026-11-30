import type { PoolClient } from "pg";
import { describe, expect, it } from "vitest";

import { FollowUpBatch } from "./syncV2-followUp.js";

/**
 * `finalizeRow` для `nutrition_prefs` (міграція 181): `prefs_key_ts` НЕ чіпається
 * (підняття міток ключів зняло б захист від старіших патчів), а
 * `prefs_key_ts_at` підтягується за новим `updated_at` лише коли карта була
 * узгоджена (`prefs_key_ts_at = updated_at`).
 */
describe("finalizeRow nutrition_prefs: prefs_key_ts_at", () => {
  it("SQL не пише prefs_key_ts і підтягує prefs_key_ts_at лише в узгодженому стані", async () => {
    const sqls: string[] = [];
    const client = {
      async query(sql: string) {
        sqls.push(sql);
        if (/UPDATE nutrition_prefs/.test(sql)) {
          return {
            rows: [
              {
                prefs_json: { a: 1 },
                active_pantry_id: null,
                updated_at: new Date("2026-11-30T10:00:00.001Z"),
              },
            ],
          };
        }
        if (/INSERT INTO sync_op_log/.test(sql)) {
          return {
            rows: [{ id: "1", server_ts: new Date("2026-11-30T10:00:01Z") }],
          };
        }
        return { rows: [] };
      },
    } as unknown as PoolClient;

    const batch = new FollowUpBatch();
    const ts = new Date("2026-11-30T10:00:00.000Z");
    batch.record(
      {
        table: "nutrition_prefs",
        row: { user_id: "u1" },
        idempotency_key: "k",
      },
      ts,
      {
        table: "nutrition_prefs",
        pk: { user_id: "u1" },
        row: { user_id: "u1", prefs_json: "{}", active_pantry_id: null },
      },
    );
    const out = await batch.finalize(client, "u1");
    expect(out).toHaveLength(1);

    const upd = sqls.find((s) => /UPDATE nutrition_prefs/.test(s))!;
    expect(upd).not.toMatch(/prefs_key_ts\s*=/);
    expect(upd).toMatch(
      /prefs_key_ts_at = CASE\s+WHEN prefs_key_ts_at = updated_at THEN/,
    );
    expect(upd).toMatch(/ELSE prefs_key_ts_at END/);
  });
});
