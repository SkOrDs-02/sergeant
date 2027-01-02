/** Status: Active. */
import type { Request, Response } from "express";
import type { PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";
import pool from "../../db.js";
import {
  aliasSnapshotRow,
  decodeSnapshotCursor,
  encodeSnapshotCursor,
  readSnapshotPage,
  requireSyncSnapshotEnabled,
  syncV2Snapshot,
  type SnapshotPage,
} from "./syncV2Snapshot.js";

vi.mock("../../db.js", () => {
  const pool = { connect: vi.fn(), query: vi.fn() };
  return { default: pool, pool };
});

const PLAN_TABLE = "nutrition_plans";
const TABLES = [PLAN_TABLE] as const;

describe("snapshot HTTP handler transaction", () => {
  it("commits a resumed snapshot before writing the response, keeping the original watermark", async () => {
    const row = {
      user_id: "test-user",
      prefs_json: { showBalance: true, _sync: { floor: 12 } },
    };
    const query = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ rows: [{ attname: "user_id" }] })
      .mockResolvedValueOnce({ rows: [{ row, row_bytes: 80, next_rn: null }] })
      .mockResolvedValueOnce(undefined);
    const release = vi.fn();
    vi.mocked(pool.connect as () => Promise<PoolClient>).mockResolvedValueOnce({
      query,
      release,
    } as unknown as PoolClient);
    const req = {
      query: {
        cursor: encodeSnapshotCursor({ t: "finyk_prefs", k: null }),
        as_of_op_id: "48",
        limit: "2",
      },
      user: { id: "test-user" },
    } as unknown as Request;
    const json = vi.fn<(page: SnapshotPage) => void>();

    await syncV2Snapshot(req, { json } as unknown as Response);

    expect(query).toHaveBeenNthCalledWith(
      1,
      "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    expect(query).toHaveBeenLastCalledWith("COMMIT");
    expect(query).toHaveBeenCalledTimes(4);
    expect(json).toHaveBeenCalledExactlyOnceWith({
      as_of_op_id: 48,
      next_cursor: null,
      ops: [
        {
          id: 48,
          table: "finyk_prefs",
          op: "insert",
          row: { user_id: "test-user", prefs_json: { showBalance: true } },
          client_ts: expect.any(String),
          server_ts: expect.any(String),
          origin_device_id: null,
        },
      ],
    });
    const [page] = json.mock.calls[0]!;
    expect(page.ops[0]?.client_ts).toBe(page.ops[0]?.server_ts);
    expect(query.mock.invocationCallOrder[3]!).toBeLessThan(
      json.mock.invocationCallOrder[0]!,
    );
    expect(release).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    "releases the connection and keeps the original error (rollback fails: %s)",
    async (rollbackFails) => {
      const readError = new Error("snapshot read failed");
      const query = vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(readError);
      if (rollbackFails) {
        query.mockRejectedValueOnce(
          new Error("connection closed during rollback"),
        );
      } else {
        query.mockResolvedValueOnce(undefined);
      }
      const release = vi.fn();
      vi.mocked(
        pool.connect as () => Promise<PoolClient>,
      ).mockResolvedValueOnce({ query, release } as unknown as PoolClient);
      const req = {
        query: {},
        user: { id: "test-user" },
      } as unknown as Request;
      const json = vi.fn();

      await expect(
        syncV2Snapshot(req, { json } as unknown as Response),
      ).rejects.toBe(readError);

      expect(query).toHaveBeenNthCalledWith(
        1,
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      expect(query).toHaveBeenLastCalledWith("ROLLBACK");
      expect(query).toHaveBeenCalledTimes(3);
      expect(release).toHaveBeenCalledTimes(1);
      expect(json).not.toHaveBeenCalled();
    },
  );
});

describe("snapshot feature flag", () => {
  it.each([undefined, "false", "true"])(
    "guards the route with SYNC_SNAPSHOT_ENABLED=%s",
    (value) => {
      vi.stubEnv("SYNC_SNAPSHOT_ENABLED", value);
      try {
        const next = vi.fn();
        requireSyncSnapshotEnabled()({} as Request, {} as Response, next);
        if (value === "true") {
          expect(next).toHaveBeenCalledExactlyOnceWith();
        } else {
          expect(next).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ name: "NotFoundError" }),
          );
        }
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );
});

describe("snapshot cursor", () => {
  it.each<{ key: Record<string, string | number> | null }>([
    { key: null },
    { key: { kind: "week", plan_key: "2026-12-28" } },
    { key: { id: 17 } },
  ])("preserves start, composite and numeric key values: $key", ({ key }) => {
    const cursor = { t: PLAN_TABLE, k: key };
    expect(decodeSnapshotCursor(encodeSnapshotCursor(cursor), TABLES)).toEqual(
      cursor,
    );
  });

  it.each([
    ["invalid JSON", "{"],
    ["non-object", "null"],
    ["other version", JSON.stringify({ v: 2, t: PLAN_TABLE, k: null })],
    ["unknown table", JSON.stringify({ v: 1, t: "routine_entries", k: null })],
    ["array key", JSON.stringify({ v: 1, t: PLAN_TABLE, k: ["week"] })],
    [
      "non-scalar key",
      JSON.stringify({ v: 1, t: PLAN_TABLE, k: { kind: true } }),
    ],
  ])("rejects a cursor with %s", (_scenario, payload) => {
    expect(() =>
      decodeSnapshotCursor(Buffer.from(payload).toString("base64url"), TABLES),
    ).toThrow("Некоректний курсор знімка");
  });
});

describe("snapshot row aliases", () => {
  it("preserves an explicit empty shopping-list value and removes the server column", () => {
    const row = { user_id: "test-user", data: null };
    expect(aliasSnapshotRow("nutrition_shopping_list", row)).toEqual({
      user_id: "test-user",
      data_json: "null",
    });
    expect(row).toHaveProperty("data", null);
  });

  it("keeps preferences and removes server-only conflict timestamps", () => {
    expect(
      aliasSnapshotRow("nutrition_prefs", {
        prefs_json: { dailyTargetKcal: 2000 },
        prefs_key_ts: { dailyTargetKcal: 123 },
        prefs_key_ts_at: "2026-12-30T00:00:00Z",
      }),
    ).toEqual({ prefs_json: { dailyTargetKcal: 2000 } });
  });

  it("keeps already normalized and unrelated rows unchanged", () => {
    const plan = { kind: "week", data_json: "{}" };
    const entry = { id: "entry", data: { untouched: true } };
    expect(aliasSnapshotRow(PLAN_TABLE, plan)).toEqual(plan);
    expect(aliasSnapshotRow("routine_entries", entry)).toEqual(entry);
  });
});

describe("readSnapshotPage", () => {
  it("continues from the prior plan kind without advancing its watermark", async () => {
    const startRow = {
      kind: "day",
      plan_key: "2026-12-21",
      updated_at: "2026-12-21T10:00:00+02:00",
      data: { meals: [] },
    };
    const nextRow = {
      kind: "week",
      plan_key: "2026-12-28",
      updated_at: "legacy-invalid",
      created_at: "2026-12-28T10:00:00+02:00",
      data: { meals: ["breakfast"] },
    };
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ as_of: "48" }] })
      .mockResolvedValueOnce({
        rows: ["user_id", "kind"].map((attname) => ({ attname })),
      })
      .mockResolvedValueOnce({
        rows: [{ row: startRow, row_bytes: 120, next_rn: "2" }],
      })
      .mockResolvedValueOnce({
        rows: [{ row: nextRow, row_bytes: 60, next_rn: null }],
      });
    const client = { query } as unknown as PoolClient;
    const opts = { limit: 2, budget: 100, tables: TABLES };

    const first = await readSnapshotPage(client, "test-user", {
      ...opts,
      cursor: null,
      asOfOpId: undefined,
    });
    expect(first.as_of_op_id).toBe(48);
    expect(first.ops).toEqual([
      {
        id: 48,
        op: "insert",
        table: PLAN_TABLE,
        row: {
          kind: "day",
          plan_key: "2026-12-21",
          updated_at: startRow.updated_at,
          data_json: '{"meals":[]}',
        },
        client_ts: "2026-12-21T08:00:00.000Z",
        server_ts: expect.any(String),
        origin_device_id: null,
      },
    ]);
    const cursor = decodeSnapshotCursor(first.next_cursor ?? "", TABLES);
    expect(cursor).toEqual({
      t: PLAN_TABLE,
      k: { kind: "day" },
    });

    const next = await readSnapshotPage(client, "test-user", {
      ...opts,
      cursor,
      asOfOpId: first.as_of_op_id,
    });
    expect(next.as_of_op_id).toBe(48);
    expect(next.next_cursor).toBeNull();
    expect(next.ops).toEqual([
      expect.objectContaining({
        id: 48,
        client_ts: "2026-12-28T08:00:00.000Z",
        row: expect.objectContaining({
          plan_key: "2026-12-28",
          data_json: '{"meals":["breakfast"]}',
        }),
      }),
    ]);
    expect(query).toHaveBeenCalledTimes(4);
    expect(query).toHaveBeenLastCalledWith(expect.any(String), [
      "test-user",
      '{"kind":"day"}',
      2,
      0,
      100,
    ]);
  });
});
