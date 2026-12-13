import type { PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";

import type { SyncV2Op } from "../../../http/schemas.js";
import { applyFizrukExerciseAliases } from "./applyExerciseAliases.js";

/**
 * Памʼять зіставлень назв вправ (`fizruk_exercise_aliases`, міграція 185,
 * спека `docs/work/specs/hubchat-attachments.md` § Тренування).
 */

const USER_ID = "user-aliases";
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
    table: "fizruk_exercise_aliases",
    op: kind,
    row: { user_id: USER_ID, ...row },
    client_ts: CLIENT_TS.toISOString(),
    idempotency_key: "k-aliases",
  } as unknown as SyncV2Op;
}

describe("fizruk_exercise_aliases: памʼять зіставлень", () => {
  it.each([
    ["без id", { exercise_id: "leg_press" }, "missing_id"],
    [
      "задовгий ключ",
      { id: "x".repeat(201), exercise_id: "leg_press" },
      "text_too_long",
    ],
    ["без вправи", { id: "жим ногами" }, "missing_exercise_id"],
    [
      "порожня вправа",
      { id: "жим ногами", exercise_id: "" },
      "missing_exercise_id",
    ],
    [
      "задовга вправа",
      { id: "жим ногами", exercise_id: "y".repeat(101) },
      "text_too_long",
    ],
  ])("відхиляє до запису: %s", async (_label, row, reason) => {
    const client = makeClient();
    const result = await applyFizrukExerciseAliases(
      client,
      op(row),
      USER_ID,
      CLIENT_TS,
    );
    expect(result).toEqual({ status: "rejected", reason });
    expect(client.query.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("upsert пише вправу і скидає deleted_at (повторний вибір воскрешає)", async () => {
    const client = makeClient(OLDER);
    const result = await applyFizrukExerciseAliases(
      client,
      op({ id: "жим ногами", exercise_id: "leg_press" }, "update"),
      USER_ID,
      CLIENT_TS,
    );
    expect(result).toEqual({ status: "applied" });
    const [sql, params] = client.query.mock.calls[1] as [string, unknown[]];
    expect(sql).toMatch(/INSERT INTO fizruk_exercise_aliases/);
    expect(sql).toMatch(/deleted_at = NULL/);
    expect(sql).toMatch(
      /fizruk_exercise_aliases\.updated_at < EXCLUDED\.updated_at/,
    );
    expect(params).toEqual(["жим ногами", USER_ID, "leg_press", CLIENT_TS]);
  });

  it("новіший рядок на сервері — lww_conflict без запису", async () => {
    const client = makeClient([
      { ...OLDER[0], updated_at: new Date("2026-11-19T00:00:00.000Z") },
    ]);
    const result = await applyFizrukExerciseAliases(
      client,
      op({ id: "жим ногами", exercise_id: "leg_press" }),
      USER_ID,
      CLIENT_TS,
    );
    expect(result).toEqual({ status: "rejected", reason: "lww_conflict" });
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  it("delete = soft-delete («забути зіставлення»)", async () => {
    const client = makeClient(OLDER);
    const result = await applyFizrukExerciseAliases(
      client,
      op({ id: "жим ногами" }, "delete"),
      USER_ID,
      CLIENT_TS,
    );
    expect(result).toEqual({ status: "applied" });
    const [sql] = client.query.mock.calls[1] as [string, unknown[]];
    expect(sql).toMatch(/SET deleted_at = \$1, updated_at = \$1/);
  });

  it("чужий user_id у рядку відхиляється", async () => {
    const client = makeClient();
    const result = await applyFizrukExerciseAliases(
      client,
      op({
        id: "жим ногами",
        exercise_id: "leg_press",
        user_id: "someone-else",
      }),
      USER_ID,
      CLIENT_TS,
    );
    expect(result.status).toBe("rejected");
    expect(client.query).not.toHaveBeenCalled();
  });
});
