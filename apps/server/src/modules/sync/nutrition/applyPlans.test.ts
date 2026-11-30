import { describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import type { PoolClient } from "pg";
import type { SyncV2Op } from "../../../http/schemas.js";
import {
  PLAN_DATA_MAX_BYTES,
  applyNutritionPlans,
  validatePlanDocument,
} from "./applyPlans.js";

const USER_ID = "user-plans";
const CLIENT_TS = new Date("2026-11-29T10:00:00.000Z");

function client(rowCount = 1): PoolClient & { query: Mock } {
  const query = vi.fn().mockResolvedValue({ rows: [], rowCount });
  return { query } as unknown as PoolClient & { query: Mock };
}

function op(
  row: Record<string, unknown>,
  kind: "insert" | "update" | "delete" = "insert",
): SyncV2Op {
  return {
    table: "nutrition_plans",
    op: kind,
    row,
    client_ts: CLIENT_TS.toISOString(),
    idempotency_key: "k",
  } as SyncV2Op;
}

const DOC = JSON.stringify({ plan: { meals: [{ name: "a" }] }, savedAt: 1 });

describe("validatePlanDocument", () => {
  it("приймає план, очищений план і лише сирий текст", () => {
    expect(validatePlanDocument(DOC)).toBeNull();
    expect(validatePlanDocument('{"plan":null,"raw":""}')).toBeNull();
    expect(validatePlanDocument('{"plan":null,"raw":"текст"}')).toBeNull();
  });

  it("відхиляє не-обʼєкт, масив, нерозбірний JSON і погані типи полів", () => {
    for (const bad of [
      "[]",
      "1",
      "null",
      "{",
      '{"plan":[]}',
      '{"plan":"x"}',
      '{"raw":5}',
      '{"savedAt":"1"}',
      '{"savedAt":-1}',
    ]) {
      expect(validatePlanDocument(bad), bad).toBe("missing_data_json");
    }
  });

  it("рахує розмір у UTF-8 байтах, а не в символах", () => {
    const ok = JSON.stringify({
      raw: "я".repeat(PLAN_DATA_MAX_BYTES / 2 - 20),
    });
    expect(validatePlanDocument(ok)).toBeNull();
    const big = JSON.stringify({
      raw: "я".repeat(PLAN_DATA_MAX_BYTES / 2 + 1),
    });
    expect(validatePlanDocument(big)).toBe("text_too_long");
  });
});

describe("applyNutritionPlans", () => {
  it("upsert-ить план з LWW-предикатом і device-local ключем без перевиведення", async () => {
    const c = client();
    const res = await applyNutritionPlans(
      c,
      op({
        user_id: USER_ID,
        kind: "day",
        plan_key: "2026-11-29",
        data_json: DOC,
      }),
      USER_ID,
      CLIENT_TS,
    );
    expect(res).toEqual({ status: "applied" });
    const [sql, params] = c.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/ON CONFLICT \(user_id, kind\) DO UPDATE/);
    expect(sql).toMatch(
      /WHERE nutrition_plans\.updated_at < EXCLUDED\.updated_at/,
    );
    expect(params).toEqual([USER_ID, "day", "2026-11-29", DOC, CLIENT_TS]);
  });

  it("приймає JSONB-обʼєкт у `data` і NULL plan_key", async () => {
    const c = client();
    const res = await applyNutritionPlans(
      c,
      op({ user_id: USER_ID, kind: "week", data: { plan: null, raw: "т" } }),
      USER_ID,
      CLIENT_TS,
    );
    expect(res).toEqual({ status: "applied" });
    expect((c.query.mock.calls[0] as [string, unknown[]])[1][2]).toBeNull();
  });

  it("lww_conflict, коли рядок новіший (rowCount 0)", async () => {
    const res = await applyNutritionPlans(
      client(0),
      op({ user_id: USER_ID, kind: "day", data_json: DOC }),
      USER_ID,
      CLIENT_TS,
    );
    expect(res).toEqual({ status: "rejected", reason: "lww_conflict" });
  });

  it.each([
    [{ user_id: USER_ID, kind: "month", data_json: DOC }, "missing_id"],
    [{ user_id: USER_ID, data_json: DOC }, "missing_id"],
    [
      { user_id: USER_ID, kind: "day", plan_key: "2026-1-1", data_json: DOC },
      "missing_date_key",
    ],
    [{ user_id: USER_ID, kind: "day" }, "missing_data_json"],
    [{ user_id: USER_ID, kind: "day", data_json: "[]" }, "missing_data_json"],
    [{ kind: "day", data_json: DOC }, "missing_user_id"],
    [{ user_id: "other", kind: "day", data_json: DOC }, "user_id_mismatch"],
  ])("відхиляє %j -> %s без запису", async (row, reason) => {
    const c = client();
    const res = await applyNutritionPlans(c, op(row), USER_ID, CLIENT_TS);
    expect(res).toEqual({ status: "rejected", reason });
    expect(c.query).not.toHaveBeenCalled();
  });

  it("не підтримує delete", async () => {
    const res = await applyNutritionPlans(
      client(),
      op({ user_id: USER_ID, kind: "day" }, "delete"),
      USER_ID,
      CLIENT_TS,
    );
    expect(res).toEqual({ status: "rejected", reason: "delete_not_supported" });
  });
});
