import type { PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";

import type { SyncV2Op } from "../../../http/schemas.js";
import { applyFizrukSettings } from "./applySettings.js";

/** Вибір людини у Фізруку (`fizruk_settings`, міграція 196). */

const USER_ID = "user-settings";
const CLIENT_TS = new Date("2026-11-18T12:00:00.000Z");
const OLDER = [
  {
    user_id: USER_ID,
    updated_at: new Date("2026-11-01T00:00:00.000Z"),
    deleted_at: null,
  },
];

function makeClient(existing: Record<string, unknown>[] = []) {
  const query = vi.fn();
  query.mockResolvedValueOnce({ rows: existing });
  query.mockResolvedValue({ rows: [], rowCount: 1 });
  return { query } as unknown as PoolClient & { query: typeof query };
}

function op(
  row: Record<string, unknown>,
  kind: SyncV2Op["op"] = "insert",
): SyncV2Op {
  return {
    table: "fizruk_settings",
    op: kind,
    row: { user_id: USER_ID, ...row },
    client_ts: CLIENT_TS.toISOString(),
    idempotency_key: "k-settings",
  } as unknown as SyncV2Op;
}

describe("fizruk_settings: вибір людини", () => {
  it.each([
    ["без id", { value: "{}" }, "missing_id"],
    ["задовгий id", { id: "x".repeat(201), value: "{}" }, "invalid_setting"],
    ["порожнє", { id: "equipment", value: "" }, "invalid_setting"],
    ["не JSON", { id: "equipment", value: "{items" }, "invalid_setting"],
    [
      "задовге",
      { id: "equipment", value: JSON.stringify("я".repeat(2001)) },
      "invalid_setting",
    ],
    ["значення немає", { id: "equipment" }, "invalid_setting"],
  ])("відхиляє до запису: %s", async (_label, row, reason) => {
    const client = makeClient();
    const result = await applyFizrukSettings(
      client,
      op(row),
      USER_ID,
      CLIENT_TS,
    );
    expect(result).toEqual({ status: "rejected", reason });
    expect(client.query.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("upsert пише текст і скидає deleted_at (новий вибір після видалення)", async () => {
    const client = makeClient(OLDER);
    const result = await applyFizrukSettings(
      client,
      op({ id: "target:chest", value: '{"sets":14}' }, "update"),
      USER_ID,
      CLIENT_TS,
    );
    expect(result).toEqual({ status: "applied" });
    const [sql, params] = client.query.mock.calls[1] as [string, unknown[]];
    expect(sql).toMatch(/INSERT INTO fizruk_settings/);
    expect(sql).toMatch(/deleted_at = NULL/);
    expect(sql).toMatch(/fizruk_settings\.updated_at < EXCLUDED\.updated_at/);
    expect(params).toEqual(["target:chest", USER_ID, '{"sets":14}', CLIENT_TS]);
  });

  it("новіший рядок на сервері — lww_conflict без запису", async () => {
    const client = makeClient([
      { ...OLDER[0], updated_at: new Date("2026-11-19T00:00:00.000Z") },
    ]);
    const result = await applyFizrukSettings(
      client,
      op({ id: "target:chest", value: '{"sets":14}' }),
      USER_ID,
      CLIENT_TS,
    );
    expect(result).toEqual({ status: "rejected", reason: "lww_conflict" });
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  it("delete = soft-delete", async () => {
    const client = makeClient(OLDER);
    const result = await applyFizrukSettings(
      client,
      op({ id: "target:chest" }, "delete"),
      USER_ID,
      CLIENT_TS,
    );
    expect(result).toEqual({ status: "applied" });
    const [sql] = client.query.mock.calls[1] as [string, unknown[]];
    expect(sql).toMatch(/SET deleted_at = \$1, updated_at = \$1/);
  });

  it("чужий user_id у рядку відхиляється", async () => {
    const client = makeClient();
    const result = await applyFizrukSettings(
      client,
      op({ id: "target:chest", value: "{}", user_id: "someone-else" }),
      USER_ID,
      CLIENT_TS,
    );
    expect(result.status).toBe("rejected");
    expect(client.query).not.toHaveBeenCalled();
  });
});
