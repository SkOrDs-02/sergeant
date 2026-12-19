import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import type { Request, Response } from "express";

vi.mock("../../db.js", () => {
  const client = { query: vi.fn(), release: vi.fn() };
  const pool = {
    connect: vi.fn(async () => client),
    query: vi.fn(),
  };
  return { default: pool, pool, __client: client };
});

vi.mock("./syncV2Stream.js", () => ({
  notifySyncV2OpsApplied: vi.fn(),
}));

vi.mock("./routine/applySync.js", () => ({
  applyRoutineEntries: vi.fn(async () => ({ status: "applied" })),
  applyRoutineStreaks: vi.fn(async () => ({ status: "applied" })),
}));

import _pool from "../../db.js";
import {
  applyRoutineEntries as _applyRoutineEntries,
  applyRoutineStreaks as _applyRoutineStreaks,
} from "./routine/applySync.js";
import {
  APPLY_REJECT_REASONS,
  ENGINE_REJECT_REASONS,
  INCREMENT_OP_SUPPORTED_TABLES,
  SYNC_V2_SUPPORTED_TABLES,
  syncV2Pull,
  syncV2Push,
} from "./syncV2.js";
import { notifySyncV2OpsApplied as _notify } from "./syncV2Stream.js";
import { SYNC_OP_LOG_COMMITTED_WATERMARK_SQL } from "./syncV2-core.js";
import {
  syncConflictsTotal,
  syncPullTruncatedTotal,
} from "../../obs/metrics.js";
import { env } from "../../env/env.js";
import { SYNC_PROTOCOL_VERSION } from "@sergeant/shared";

interface PoolStub {
  connect: Mock;
  query: Mock;
}
interface ClientStub {
  query: Mock;
  release: Mock;
}

const pool = _pool as unknown as PoolStub;
// Кешуємо посилання на client-stub, який повертає `pool.connect()` за замовчуванням.
const dbModule = (await import("../../db.js")) as unknown as {
  __client: ClientStub;
};
const client = dbModule.__client;
const notify = _notify as unknown as Mock;
const applyRoutineEntries = _applyRoutineEntries as unknown as Mock;
const applyRoutineStreaks = _applyRoutineStreaks as unknown as Mock;

interface TestRes {
  statusCode: number;
  body: unknown;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
}

function makeRes(): TestRes & Response {
  const res: TestRes = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as TestRes & Response;
}

interface ReqInit {
  body?: unknown;
  query?: Record<string, unknown>;
  headers?: Record<string, string | undefined>;
  userId?: string;
}

function makeReq({
  body,
  query,
  headers,
  userId = "u_1",
}: ReqInit = {}): Request {
  return {
    body: body ?? {},
    query: query ?? {},
    headers: headers ?? {},
    user: { id: userId },
  } as unknown as Request;
}

beforeEach(() => {
  vi.clearAllMocks();
  pool.connect.mockResolvedValue(client);
  client.query.mockReset();
  client.release.mockReset();
  notify.mockReset();
  applyRoutineEntries.mockReset();
  applyRoutineEntries.mockResolvedValue({ status: "applied" });
});

// ────────────────────────────────────────────────────────────────────────────
// Constants — стабільність контракту, який споживається метриками,
// дашбордами та документацією (`docs/operations/observability/metrics.md`).
// ────────────────────────────────────────────────────────────────────────────

describe("APPLY_REJECT_REASONS / ENGINE_REJECT_REASONS — frozen contract", () => {
  it("APPLY_REJECT_REASONS — як `as const`-масив зі стабільним початком", () => {
    expect(Array.isArray(APPLY_REJECT_REASONS)).toBe(true);
    // Sentinel-літерали з документації — якщо хтось перейменує, тест червоніє.
    expect(APPLY_REJECT_REASONS).toContain("lww_conflict");
    expect(APPLY_REJECT_REASONS).toContain("tombstoned");
    expect(APPLY_REJECT_REASONS).toContain("user_id_mismatch");
    expect(APPLY_REJECT_REASONS).toContain("missing_id");
    expect(APPLY_REJECT_REASONS).toContain("invalid_delta"); // PR #042b
  });

  it("APPLY_REJECT_REASONS — без дублікатів", () => {
    const set = new Set(APPLY_REJECT_REASONS);
    expect(set.size).toBe(APPLY_REJECT_REASONS.length);
  });

  it("ENGINE_REJECT_REASONS містить engine-only причини", () => {
    expect(ENGINE_REJECT_REASONS).toEqual(
      expect.arrayContaining([
        "clock_skew",
        "table_not_allowed",
        "apply_failed",
        "duplicate",
        "op_not_supported",
        "oplog_write_failed",
      ]),
    );
  });

  it("APPLY ↔ ENGINE — дизʼюнктивні множини (жодного перетину)", () => {
    const apply = new Set<string>(APPLY_REJECT_REASONS);
    for (const r of ENGINE_REJECT_REASONS) {
      expect(apply.has(r)).toBe(false);
    }
  });
});

describe("INCREMENT_OP_SUPPORTED_TABLES / SYNC_V2_SUPPORTED_TABLES", () => {
  it("INCREMENT — Set із гарантованим routine_streaks (PR #042b)", () => {
    expect(INCREMENT_OP_SUPPORTED_TABLES).toBeInstanceOf(Set);
    expect(INCREMENT_OP_SUPPORTED_TABLES.has("routine_streaks")).toBe(true);
  });

  it("SYNC_V2_SUPPORTED_TABLES — frozen-масив із core whitelist", () => {
    expect(Object.isFrozen(SYNC_V2_SUPPORTED_TABLES)).toBe(true);
    expect(SYNC_V2_SUPPORTED_TABLES).toEqual(
      expect.arrayContaining([
        "routine_entries",
        "routine_streaks",
        "fizruk_workouts",
        "nutrition_meals",
        "finyk_budgets",
      ]),
    );
  });

  it("INCREMENT-whitelist — підмножина SYNC_V2_SUPPORTED_TABLES", () => {
    const all = new Set(SYNC_V2_SUPPORTED_TABLES);
    for (const t of INCREMENT_OP_SUPPORTED_TABLES) {
      expect(all.has(t)).toBe(true);
    }
  });
});

// ────────────────────────────────────────────────────────────────────────────
// syncV2Push — early-exit / validation (без DB-пути)
// ────────────────────────────────────────────────────────────────────────────

describe("syncV2Push · validation gate", () => {
  it("ValidationError на порожній body → pool.connect не викликається", async () => {
    const req = makeReq({ body: {} });
    await expect(syncV2Push(req, makeRes())).rejects.toMatchObject({
      name: "ValidationError",
    });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("ValidationError на пустий ops-масив (schema min(1))", async () => {
    const req = makeReq({ body: { ops: [] } });
    await expect(syncV2Push(req, makeRes())).rejects.toMatchObject({
      name: "ValidationError",
    });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("ValidationError на op без обовʼязкового поля", async () => {
    const req = makeReq({
      body: {
        ops: [
          {
            // table missing
            op: "insert",
            row: {},
            client_ts: "2026-01-01T00:00:00.000Z",
            idempotency_key: "k1",
          },
        ],
      },
    });
    await expect(syncV2Push(req, makeRes())).rejects.toMatchObject({
      name: "ValidationError",
    });
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

// ────────────────────────────────────────────────────────────────────────────
// syncV2Push — duplicate-only batch (idempotency replay)
// ────────────────────────────────────────────────────────────────────────────

describe("syncV2Push · idempotency replay (duplicate-only)", () => {
  function validOp(idempotency_key: string) {
    return {
      table: "routine_entries",
      op: "insert" as const,
      row: { id: "x" },
      client_ts: "2026-01-01T00:00:00.000Z",
      idempotency_key,
    };
  }

  it("батч із лише duplicate ops → повертає кешовані статуси, без INSERT", async () => {
    // BEGIN, один дедуп-SELECT на весь батч, потім COMMIT.
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({
        rows: [
          {
            id: "12",
            status: "rejected",
            reject_reason: "lww_conflict",
            idempotency_key: "k_b",
          },
          {
            id: "11",
            status: "applied",
            reject_reason: null,
            idempotency_key: "k_a",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = makeReq({
      body: { ops: [validOp("k_a"), validOp("k_b")] },
    });
    const res = makeRes();

    await syncV2Push(req, res);

    expect(res.statusCode).toBe(200);
    const body = res.body as {
      accepted: number;
      last_op_id: number;
      results: Array<{ status: string; reason?: string }>;
      server_now: string;
    };
    expect(body.accepted).toBe(1); // одна applied-replay
    expect(body.last_op_id).toBe(12); // bigint→number coerce
    // Замір зсуву годинника на клієнті: ISO-мітка сервера в кожній відповіді.
    expect(Number.isNaN(Date.parse(body.server_now))).toBe(false);
    expect(body.results).toEqual([
      { idempotency_key: "k_a", status: "applied" },
      {
        idempotency_key: "k_b",
        status: "rejected",
        reason: "lww_conflict",
      },
    ]);

    // data-12: user-lock sync_op_log береться ДРУГИМ запитом — одразу після
    // BEGIN і до дедуп-SELECT та будь-якого запису.
    expect(String(client.query.mock.calls[0]?.[0])).toBe("BEGIN");
    expect(String(client.query.mock.calls[1]?.[0])).toContain(
      "pg_advisory_xact_lock(hashtext('sync_op_log'), hashtext($1))",
    );
    expect(client.query.mock.calls[1]?.[1]).toEqual(["u_1"]);

    // Жодного INSERT INTO sync_op_log не зроблено.
    const insertCalls = client.query.mock.calls.filter((c) =>
      String(c[0]).includes("INSERT INTO sync_op_log"),
    );
    expect(insertCalls.length).toBe(0);

    // SSE-стрім НЕ нотифікується для duplicate-replay (порожній accumulator).
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("u_1", []);

    // client.release() завжди викликається у finally.
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("status='duplicate' (legacy-replay) → reason='duplicate' у відповіді", async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({
        rows: [
          {
            id: "5",
            status: "duplicate",
            reject_reason: null,
            idempotency_key: "k_d",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = makeReq({ body: { ops: [validOp("k_d")] } });
    const res = makeRes();
    await syncV2Push(req, res);
    const body = res.body as { results: Array<{ reason?: string }> };
    expect(body.results[0]!.reason).toBe("duplicate");
  });

  it("транзакція кидає → ROLLBACK + release + throw наверх", async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockRejectedValueOnce(new Error("DB exploded")) // SELECT fails
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    const req = makeReq({ body: { ops: [validOp("k_x")] } });
    const res = makeRes();

    await expect(syncV2Push(req, res)).rejects.toThrow("DB exploded");

    // ROLLBACK та release обидва викликались.
    const rollbackCalls = client.query.mock.calls.filter(
      (c) => c[0] === "ROLLBACK",
    );
    expect(rollbackCalls.length).toBe(1);
    expect(client.release).toHaveBeenCalledTimes(1);
    // notifySyncV2OpsApplied НЕ викликається на failed-COMMIT.
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("syncV2Push · new-op apply path", () => {
  function validOp(idempotency_key: string) {
    return {
      table: "routine_entries",
      op: "insert" as const,
      row: { id: "entry-1", title: "Morning" },
      client_ts: "2026-01-01T00:00:00.000Z",
      idempotency_key,
    };
  }

  function op(
    idempotency_key: string,
    overrides: Record<string, unknown> = {},
  ) {
    return { ...validOp(idempotency_key), ...overrides };
  }

  function mockInsertPath(insertedId: string, serverTs: Date) {
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({
        rows: [{ id: insertedId, server_ts: serverTs }],
      })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT
  }

  it("applies a supported op, writes sync_op_log, and notifies the stream", async () => {
    const serverTs = new Date("2026-01-01T00:00:05.000Z");
    mockInsertPath("41", serverTs);

    const req = makeReq({
      body: { ops: [op("new-applied")] },
      headers: { "x-origin-device-id": "device-A" },
    });
    const res = makeRes();

    await syncV2Push(req, res);

    expect(applyRoutineEntries).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ idempotency_key: "new-applied" }),
      "u_1",
      new Date("2026-01-01T00:00:00.000Z"),
      { originDeviceId: "device-A" },
    );
    expect(res.body).toEqual({
      accepted: 1,
      last_op_id: 41,
      server_now: expect.any(String),
      results: [{ idempotency_key: "new-applied", status: "applied" }],
    });
    expect(notify).toHaveBeenCalledWith("u_1", [
      {
        id: 41,
        table: "routine_entries",
        op: "insert",
        row: { id: "entry-1", title: "Morning" },
        client_ts: "2026-01-01T00:00:00.000Z",
        server_ts: serverTs.toISOString(),
        origin_device_id: "device-A",
      },
    ]);
  });

  it("rejects unknown tables before apply and before sync_op_log", async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = makeReq({
      body: {
        ops: [
          op("unknown-table", {
            table: "not_allowed",
          }),
        ],
      },
    });
    const res = makeRes();

    await syncV2Push(req, res);

    expect(applyRoutineEntries).not.toHaveBeenCalled();
    // data-48: жодного INSERT/SAVEPOINT - оп невідомої таблиці в журнал не йде.
    expect(
      client.query.mock.calls.some(([sql]) =>
        /INSERT INTO sync_op_log|SAVEPOINT/.test(String(sql)),
      ),
    ).toBe(false);
    expect(res.body).toEqual({
      accepted: 0,
      last_op_id: 0,
      server_now: expect.any(String),
      results: [
        {
          idempotency_key: "unknown-table",
          status: "rejected",
          reason: "table_not_allowed",
        },
      ],
    });
  });

  it("клієнт новіший за сервер: невідома таблиця -> retry/unknown_table, без журналу, решта батча застосовується", async () => {
    applyRoutineEntries.mockResolvedValueOnce({ status: "applied" });
    const serverTs = new Date("2026-01-01T00:00:05.000Z");
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [{ id: "7", server_ts: serverTs }] })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE op_log_write
      .mockResolvedValueOnce({ rows: [] }) // RELEASE op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const res = makeRes();
    await syncV2Push(
      makeReq({
        query: { sync_protocol: String(SYNC_PROTOCOL_VERSION + 1) },
        body: {
          ops: [op("future", { table: "future_table" }), op("ok")],
        },
      }),
      res,
    );

    expect(res.body).toMatchObject({
      accepted: 1,
      results: [
        { idempotency_key: "future", status: "retry", reason: "unknown_table" },
        { idempotency_key: "ok", status: "applied" },
      ],
    });
    const inserts = client.query.mock.calls.filter(([sql]) =>
      /INSERT INTO sync_op_log/.test(String(sql)),
    );
    expect(inserts).toHaveLength(1);
    expect((inserts[0]![1] as unknown[])[2]).toBe("routine_entries");
  });

  it("rejects unsupported increment ops without calling the table apply function", async () => {
    const serverTs = new Date("2026-01-01T00:00:05.000Z");
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [{ id: "43", server_ts: serverTs }] })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = makeReq({
      body: {
        ops: [
          op("unsupported-increment", {
            op: "increment",
            row: { id: "entry-1", delta: 1 },
          }),
        ],
      },
    });
    const res = makeRes();

    await syncV2Push(req, res);

    expect(applyRoutineEntries).not.toHaveBeenCalled();
    expect(res.body).toMatchObject({
      accepted: 0,
      results: [
        {
          idempotency_key: "unsupported-increment",
          status: "rejected",
          reason: "op_not_supported",
        },
      ],
    });
  });

  describe("increment, старший за вікно чистки журналу (ADR-0105 §2)", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const savedDays = env.SYNC_OP_LOG_APPLIED_RETENTION_DAYS;

    function streakIncrement(key: string, ageMs: number) {
      return op(key, {
        table: "routine_streaks",
        op: "increment",
        row: { id: "streak-1", delta: 1 },
        client_ts: new Date(Date.now() - ageMs).toISOString(),
      });
    }

    it("за увімкненої чистки відхиляється без apply", async () => {
      env.SYNC_OP_LOG_APPLIED_RETENTION_DAYS = 90;
      try {
        client.query
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({ rows: [] }) // user-lock
          .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT
          .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
          .mockResolvedValueOnce({
            rows: [{ id: "45", server_ts: new Date() }],
          })
          .mockResolvedValueOnce({ rows: [] }) // RELEASE op_log_write
          .mockResolvedValueOnce({ rows: [] }); // COMMIT
        const res = makeRes();

        await syncV2Push(
          makeReq({ body: { ops: [streakIncrement("old-inc", 95 * DAY)] } }),
          res,
        );

        expect(applyRoutineStreaks).not.toHaveBeenCalled();
        expect(res.body).toMatchObject({
          accepted: 0,
          results: [
            {
              idempotency_key: "old-inc",
              status: "rejected",
              reason: "stale_increment",
            },
          ],
        });
      } finally {
        env.SYNC_OP_LOG_APPLIED_RETENTION_DAYS = savedDays;
      }
    });

    it("свіжий increment за увімкненої чистки застосовується", async () => {
      env.SYNC_OP_LOG_APPLIED_RETENTION_DAYS = 90;
      try {
        mockInsertPath("46", new Date());
        const res = makeRes();

        await syncV2Push(
          makeReq({ body: { ops: [streakIncrement("new-inc", DAY)] } }),
          res,
        );

        expect(applyRoutineStreaks).toHaveBeenCalledTimes(1);
        expect(res.body).toMatchObject({
          accepted: 1,
          results: [{ idempotency_key: "new-inc", status: "applied" }],
        });
      } finally {
        env.SYNC_OP_LOG_APPLIED_RETENTION_DAYS = savedDays;
      }
    });

    it("за вимкненої чистки (дефолт 0) старий increment не відхиляється", async () => {
      expect(env.SYNC_OP_LOG_APPLIED_RETENTION_DAYS).toBe(0);
      mockInsertPath("47", new Date());
      const res = makeRes();

      await syncV2Push(
        makeReq({ body: { ops: [streakIncrement("old-inc-off", 400 * DAY)] } }),
        res,
      );

      expect(applyRoutineStreaks).toHaveBeenCalledTimes(1);
      expect(res.body).toMatchObject({
        results: [{ idempotency_key: "old-inc-off", status: "applied" }],
      });
    });
  });

  it("persists apply-level rejections from the table apply function", async () => {
    applyRoutineEntries.mockResolvedValueOnce({
      status: "rejected",
      reason: "lww_conflict",
    });
    mockInsertPath("44", new Date("2026-01-01T00:00:05.000Z"));

    const req = makeReq({ body: { ops: [op("apply-rejected")] } });
    const res = makeRes();

    await syncV2Push(req, res);

    expect(res.body).toMatchObject({
      accepted: 0,
      last_op_id: 44,
      results: [
        {
          idempotency_key: "apply-rejected",
          status: "rejected",
          reason: "lww_conflict",
        },
      ],
    });
  });

  it("turns apply exceptions into apply_failed rejections and continues the batch", async () => {
    applyRoutineEntries.mockRejectedValueOnce(new Error("apply boom"));
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({
        rows: [{ id: "45", server_ts: new Date("2026-01-01T00:00:05.000Z") }],
      })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = makeReq({ body: { ops: [op("apply-throws")] } });
    const res = makeRes();

    await syncV2Push(req, res);

    expect(client.query).toHaveBeenCalledWith("ROLLBACK TO SAVEPOINT op_apply");
    expect(res.body).toMatchObject({
      accepted: 0,
      last_op_id: 45,
      results: [
        {
          idempotency_key: "apply-throws",
          status: "rejected",
          reason: "apply_failed",
        },
      ],
    });
  });

  // data-18: гонка першого INSERT того самого id. Програвший INSERT падає з
  // 23505, і без ретраю новіша правка отримувала термінальний apply_failed.
  describe("data-18: ретрай apply після unique_violation", () => {
    const uniqueViolation = () =>
      Object.assign(new Error("duplicate key value"), { code: "23505" });

    function mockRetryPath(insertedId: string) {
      client.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
        .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
        .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
        .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_apply (перед ретраєм)
        .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
        .mockResolvedValueOnce({
          rows: [
            { id: insertedId, server_ts: new Date("2026-01-01T00:00:05.000Z") },
          ],
        })
        .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
        .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
        .mockResolvedValueOnce({ rows: [] }); // COMMIT
    }

    function insertParams(): unknown[] {
      const call = client.query.mock.calls.find(
        (c) =>
          typeof c[0] === "string" && c[0].includes("INSERT INTO sync_op_log"),
      );
      return (call?.[1] ?? []) as unknown[];
    }

    it("23505 на першій спробі: apply повторюється в тому ж savepoint, оп applied, у журнал іде один applied-рядок", async () => {
      applyRoutineEntries
        .mockReset()
        .mockRejectedValueOnce(uniqueViolation())
        .mockResolvedValueOnce({ status: "applied" });
      mockRetryPath("60");

      const res = makeRes();
      await syncV2Push(makeReq({ body: { ops: [op("race-retry")] } }), res);

      expect(applyRoutineEntries).toHaveBeenCalledTimes(2);
      expect(res.body).toMatchObject({
        accepted: 1,
        last_op_id: 60,
        results: [{ idempotency_key: "race-retry", status: "applied" }],
      });

      const sqls = client.query.mock.calls.map((c) => c[0]);
      expect(
        sqls.filter((s) => s === "ROLLBACK TO SAVEPOINT op_apply"),
      ).toHaveLength(1);
      expect(
        sqls.filter(
          (s) => typeof s === "string" && s.includes("INSERT INTO sync_op_log"),
        ),
      ).toHaveLength(1);
      // savepoint op_apply відкритий до запису в журнал і лише потім звільнений.
      expect(sqls.indexOf("ROLLBACK TO SAVEPOINT op_apply")).toBeLessThan(
        sqls.indexOf("SAVEPOINT op_log_write"),
      );
      expect(sqls.indexOf("RELEASE SAVEPOINT op_apply")).toBeGreaterThan(
        sqls.indexOf("RELEASE SAVEPOINT op_log_write"),
      );
      // status = $8, reject_reason = $9
      expect(insertParams()[7]).toBe("applied");
      expect(insertParams()[8]).toBeNull();
    });

    it("друга спроба повертає lww_conflict: це штатна відмова, а не apply_failed", async () => {
      applyRoutineEntries
        .mockReset()
        .mockRejectedValueOnce(uniqueViolation())
        .mockResolvedValueOnce({ status: "rejected", reason: "lww_conflict" });
      mockRetryPath("61");

      const res = makeRes();
      await syncV2Push(makeReq({ body: { ops: [op("race-lww")] } }), res);

      expect(res.body).toMatchObject({
        accepted: 0,
        results: [
          {
            idempotency_key: "race-lww",
            status: "rejected",
            reason: "lww_conflict",
          },
        ],
      });
    });

    it("друга 23505 поспіль лишається apply_failed (без нескінченного ретраю)", async () => {
      applyRoutineEntries
        .mockReset()
        .mockRejectedValueOnce(uniqueViolation())
        .mockRejectedValueOnce(uniqueViolation());
      client.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
        .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
        .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
        .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_apply (перед ретраєм)
        .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_apply (catch)
        .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
        .mockResolvedValueOnce({
          rows: [{ id: "62", server_ts: new Date("2026-01-01T00:00:05.000Z") }],
        })
        .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
        .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = makeRes();
      await syncV2Push(makeReq({ body: { ops: [op("race-twice")] } }), res);

      expect(applyRoutineEntries).toHaveBeenCalledTimes(2);
      expect(res.body).toMatchObject({
        accepted: 0,
        results: [
          {
            idempotency_key: "race-twice",
            status: "rejected",
            reason: "apply_failed",
          },
        ],
      });
    });

    it.each([
      ["40P01", "deadlock_detected"],
      ["55P03", "lock_not_available"],
      ["57014", "query_canceled"],
    ])(
      "транзієнтний %s не ретраїться в транзакції: status=retry, у журнал не пишеться",
      async (code, reason) => {
        applyRoutineEntries
          .mockReset()
          .mockRejectedValueOnce(
            Object.assign(new Error("transient"), { code }),
          );
        client.query
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
          .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
          .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
          .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_apply
          .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
          .mockResolvedValueOnce({ rows: [] }); // COMMIT

        const res = makeRes();
        await syncV2Push(makeReq({ body: { ops: [op("transient")] } }), res);

        expect(applyRoutineEntries).toHaveBeenCalledTimes(1);
        expect(res.body).toMatchObject({
          accepted: 0,
          results: [{ idempotency_key: "transient", status: "retry", reason }],
        });
        const sqls = client.query.mock.calls.map((c) => c[0]);
        expect(
          sqls.some(
            (q) =>
              typeof q === "string" && q.includes("INSERT INTO sync_op_log"),
          ),
        ).toBe(false);
      },
    );

    it("apply повернув retry: оп відкочується, у журнал не пишеться", async () => {
      applyRoutineEntries.mockReset().mockResolvedValueOnce({
        status: "retry",
        reason: "prefs_patch_without_base",
      });
      client.query.mockResolvedValue({ rows: [] });

      const res = makeRes();
      await syncV2Push(makeReq({ body: { ops: [op("no-base")] } }), res);

      expect(res.body).toMatchObject({
        accepted: 0,
        results: [
          {
            idempotency_key: "no-base",
            status: "retry",
            reason: "prefs_patch_without_base",
          },
        ],
      });
      const sqls = client.query.mock.calls.map((c) => c[0]);
      expect(sqls).toContain("ROLLBACK TO SAVEPOINT op_apply");
      expect(
        sqls.some(
          (q) => typeof q === "string" && q.includes("INSERT INTO sync_op_log"),
        ),
      ).toBe(false);
    });

    it("нетранзієнтна помилка (42P01) лишається термінальним apply_failed", async () => {
      applyRoutineEntries
        .mockReset()
        .mockRejectedValueOnce(
          Object.assign(new Error("relation missing"), { code: "42P01" }),
        );
      client.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
        .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
        .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
        .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_apply
        .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
        .mockResolvedValueOnce({
          rows: [{ id: "63", server_ts: new Date("2026-01-01T00:00:05.000Z") }],
        })
        .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
        .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = makeRes();
      await syncV2Push(makeReq({ body: { ops: [op("no-retry")] } }), res);

      expect(applyRoutineEntries).toHaveBeenCalledTimes(1);
      expect(res.body).toMatchObject({
        results: [
          {
            idempotency_key: "no-retry",
            status: "rejected",
            reason: "apply_failed",
          },
        ],
      });
    });
  });
});

// ────────────────────────────────────────────────────────────────────────────
// data-51: годинник пристрою, що поспішає. Доти сервер приймав client_ts до
// +1 год і писав його в updated_at як є: пристрій +50 хв «замикав» рядок, і
// кожна правка з правильного годинника за цей час отримувала lww_conflict.
// Тут apply — справжній LWW у памʼяті (`updated_at >= clientTs` → конфлікт),
// тож тест бачить рівно ту мітку, яку сервер записав би в рядок.
// ────────────────────────────────────────────────────────────────────────────

describe("syncV2Push · годинник пристрою (data-51)", () => {
  const NOW = Date.parse("2026-11-21T12:00:00.000Z");
  const MIN = 60 * 1000;
  let rowUpdatedAt: Map<string, number>;
  let nextOpId: number;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    rowUpdatedAt = new Map();
    nextOpId = 1;
    applyRoutineEntries.mockImplementation(
      async (_c: unknown, o: { row: { id: string } }, _u: string, ts: Date) => {
        const prev = rowUpdatedAt.get(o.row.id);
        if (prev !== undefined && prev >= ts.getTime()) {
          return { status: "rejected", reason: "lww_conflict" };
        }
        rowUpdatedAt.set(o.row.id, ts.getTime());
        return { status: "applied" };
      },
    );
    client.query.mockImplementation(async (sql: string) =>
      /INSERT INTO sync_op_log/.test(String(sql))
        ? {
            rows: [{ id: String(nextOpId++), server_ts: new Date(Date.now()) }],
          }
        : { rows: [] },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function entryOp(key: string, clientMs: number, title: string) {
    return {
      table: "routine_entries",
      op: "update" as const,
      row: { id: "entry-1", title },
      client_ts: new Date(clientMs).toISOString(),
      idempotency_key: key,
    };
  }

  async function push(ops: unknown[]) {
    const res = makeRes();
    await syncV2Push(makeReq({ body: { ops } }), res);
    return res.body as {
      accepted: number;
      results: Array<{
        idempotency_key: string;
        status: string;
        reason?: string;
        client_ts?: string;
      }>;
    };
  }

  function opLogClientTs(): number[] {
    return client.query.mock.calls
      .filter(([sql]) => /INSERT INTO sync_op_log/.test(String(sql)))
      .map(([, params]) => ((params as unknown[])[5] as Date).getTime());
  }

  it("пристрій +50 хв: retry / clock_skew без apply і без журналу; пізніша правка з правильного годинника застосовується", async () => {
    const fast = await push([entryOp("fast", NOW + 50 * MIN, "fast")]);
    expect(fast.results).toEqual([
      { idempotency_key: "fast", status: "retry", reason: "clock_skew" },
    ]);
    expect(applyRoutineEntries).not.toHaveBeenCalled();
    expect(opLogClientTs()).toEqual([]);

    vi.setSystemTime(NOW + MIN);
    const honest = await push([entryOp("honest", NOW + MIN, "honest")]);
    expect(honest.results).toEqual([
      { idempotency_key: "honest", status: "applied" },
    ]);
  });

  it("пристрій +90 с (у межах допуску): updated_at обрізається до server_now і не замикає рядок", async () => {
    const fast = await push([entryOp("fast", NOW + 90_000, "fast")]);
    expect(fast.results[0]).toMatchObject({ status: "applied" });
    // Apply і журнал (а з ним pull / SSE інших пристроїв) бачать server_now.
    expect(applyRoutineEntries.mock.calls[0]![3]).toEqual(new Date(NOW));
    expect(opLogClientTs()).toEqual([NOW]);
    expect(notify.mock.calls[0]![1][0].client_ts).toBe(
      new Date(NOW).toISOString(),
    );

    // Правильний годинник, через 10 с — раніше за +90 с пристрою, але пізніше
    // за момент, коли сервер прийняв його правку. Доти — lww_conflict.
    vi.setSystemTime(NOW + 10_000);
    const honest = await push([entryOp("honest", NOW + 10_000, "honest")]);
    expect(honest.results).toEqual([
      { idempotency_key: "honest", status: "applied" },
    ]);
  });

  it("обрізана мітка повертається в результаті опа, необрізана — ні (rv-sync-clock)", async () => {
    // Без поля пристрій лишав у себе updated_at = NOW + 90 с і відкидав
    // пізнішу чужу правку (NOW + 30 с) як старішу: розходження до наступної
    // правки рядка, бо власний оп pull фільтрує за origin.
    const fast = await push([entryOp("fast", NOW + 90_000, "fast")]);
    expect(fast.results).toEqual([
      {
        idempotency_key: "fast",
        status: "applied",
        client_ts: new Date(NOW).toISOString(),
      },
    ]);
    vi.setSystemTime(NOW + 10_000);
    const honest = await push([entryOp("honest", NOW + 5_000, "honest")]);
    expect(honest.results).toEqual([
      { idempotency_key: "honest", status: "applied" },
    ]);
  });

  it("повтор уже записаного опа віддає ту саму обрізану мітку з журналу", async () => {
    client.query.mockImplementation(async (sql: string) =>
      /idempotency_key = ANY/.test(String(sql))
        ? {
            rows: [
              {
                id: "7",
                status: "applied",
                reject_reason: null,
                client_ts: new Date(NOW - 60_000),
                idempotency_key: "fast",
              },
            ],
          }
        : { rows: [] },
    );
    const body = await push([entryOp("fast", NOW + 30_000, "fast")]);
    expect(body.results).toEqual([
      {
        idempotency_key: "fast",
        status: "applied",
        client_ts: new Date(NOW - 60_000).toISOString(),
      },
    ]);
    expect(applyRoutineEntries).not.toHaveBeenCalled();
  });

  it("кілька правок одного рядка з пристрою, що поспішає, в одному пуші: остання виграє", async () => {
    const body = await push([
      entryOp("a", NOW + 60_000, "a"),
      entryOp("b", NOW + 61_000, "b"),
    ]);
    expect(body.results.map((r) => r.status)).toEqual(["applied", "applied"]);
    expect(opLogClientTs()).toEqual([NOW, NOW + 1]);
  });

  it("мітка в минулому не змінюється", async () => {
    await push([entryOp("past", NOW - 5_000, "past")]);
    expect(opLogClientTs()).toEqual([NOW - 5_000]);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Запис в оп-лог під savepoint-ом. Доти INSERT стояв голим у зовнішній
// транзакції, тож його помилка робила ROLLBACK УСЬОГО батча (500 на сотню
// рядків через один оп), а клієнт палив спробу всім ста.
// ────────────────────────────────────────────────────────────────────────────

describe("syncV2Push · op-log write під savepoint", () => {
  function op(
    idempotency_key: string,
    overrides: Record<string, unknown> = {},
  ) {
    return {
      table: "routine_entries",
      op: "insert" as const,
      row: { id: "entry-1", title: "Morning" },
      client_ts: "2026-01-01T00:00:00.000Z",
      idempotency_key,
      ...overrides,
    };
  }

  it("тригер (б): помилка запису журналу відхиляє ОДИН оп і не валить батч", async () => {
    // Реальний тригер — `U+0000` у рядковому полі `row`: zod пропускає,
    // Postgres `jsonb` ні. Тут його імітує відмова самого INSERT-а.
    const serverTs = new Date("2026-01-01T00:00:05.000Z");
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      // --- оп 1: журнал падає ---
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockRejectedValueOnce(
        new Error(
          "unsupported Unicode escape sequence: \\u0000 cannot be converted to text",
        ),
      )
      .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_apply (data-17)
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      // --- оп 2: цілком здоровий сусід (дедуп уже зроблено одним SELECT-ом) ---
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [{ id: "77", server_ts: serverTs }] })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = makeReq({
      body: { ops: [op("poison-pill"), op("healthy-neighbour")] },
    });
    const res = makeRes();

    await syncV2Push(req, res);

    // Головне: сусід доїхав, а не згорів разом з отруйним опом.
    expect(res.body).toMatchObject({
      accepted: 1,
      last_op_id: 77,
      results: [
        {
          idempotency_key: "poison-pill",
          status: "rejected",
          reason: "oplog_write_failed",
        },
        { idempotency_key: "healthy-neighbour", status: "applied" },
      ],
    });
    // Локальний відкат — так, глобального ROLLBACK — ні.
    expect(client.query).toHaveBeenCalledWith(
      "ROLLBACK TO SAVEPOINT op_log_write",
    );
    // data-17: журнал не прийняв оп -> apply відкочується разом із ним
    // (атомарність), і саме ДО звільнення savepoint-а `op_apply`. Без цього
    // доменний рядок лишався закоміченим, а автор бачив `rejected`.
    const sqls = client.query.mock.calls.map((c) => c[0] as string);
    const rollbackApply = sqls.indexOf("ROLLBACK TO SAVEPOINT op_apply");
    expect(rollbackApply).toBeGreaterThan(
      sqls.indexOf("ROLLBACK TO SAVEPOINT op_log_write"),
    );
    expect(sqls.indexOf("RELEASE SAVEPOINT op_apply")).toBeGreaterThan(
      rollbackApply,
    );
    expect(
      client.query.mock.calls.filter((c) => c[0] === "ROLLBACK"),
    ).toHaveLength(0);
    expect(client.query).toHaveBeenCalledWith("COMMIT");
  });

  it("тригер (а): гонка вкладок деградує у штатний duplicate, а не в 500", async () => {
    // Клієнтський гард «один тік за раз» живе per-runtime, тобто per-tab:
    // дві вкладки одного акаунта дренять ті самі рядки й б'ються об
    // унікальний `sync_op_log_user_idem_key`.
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча: ще порожньо
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // INSERT … DO NOTHING → нічого
      .mockResolvedValueOnce({
        rows: [{ id: "88", status: "applied", reject_reason: null }],
      }) // SELECT рядка переможця гонки
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_apply (гонку програно)
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = makeReq({ body: { ops: [op("raced-by-second-tab")] } });
    const res = makeRes();

    await syncV2Push(req, res);

    expect(res.body).toMatchObject({
      accepted: 1,
      last_op_id: 88,
      results: [{ idempotency_key: "raced-by-second-tab", status: "applied" }],
    });
    expect(
      client.query.mock.calls.filter((c) => c[0] === "ROLLBACK"),
    ).toHaveLength(0);
    // Переможець гонки вже записав цей оп, тож наш apply відкочується.
    expect(client.query).toHaveBeenCalledWith("ROLLBACK TO SAVEPOINT op_apply");
  });

  it("гонка з відхиленим рядком переможця віддає його reason, а не свій", async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // INSERT … DO NOTHING
      .mockResolvedValueOnce({
        rows: [{ id: "89", status: "rejected", reject_reason: "lww_conflict" }],
      })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_apply (гонку програно)
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const res = makeRes();
    await syncV2Push(makeReq({ body: { ops: [op("raced-rejected")] } }), res);

    expect(res.body).toMatchObject({
      accepted: 0,
      results: [
        {
          idempotency_key: "raced-rejected",
          status: "rejected",
          reason: "lww_conflict",
        },
      ],
    });
  });

  it("конфлікт без рядка — oplog_write_failed, а не мовчазний applied", async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // INSERT … DO NOTHING
      .mockResolvedValueOnce({ rows: [] }) // SELECT — і рядка немає
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT op_apply (гонку програно)
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const res = makeRes();
    await syncV2Push(makeReq({ body: { ops: [op("phantom-conflict")] } }), res);

    expect(res.body).toMatchObject({
      accepted: 0,
      results: [
        {
          idempotency_key: "phantom-conflict",
          status: "rejected",
          reason: "oplog_write_failed",
        },
      ],
    });
  });

  it("INSERT несе ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING", async () => {
    const serverTs = new Date("2026-01-01T00:00:05.000Z");
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [{ id: "90", server_ts: serverTs }] })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    await syncV2Push(
      makeReq({ body: { ops: [op("shape-check")] } }),
      makeRes(),
    );

    const insertCall = client.query.mock.calls.find(
      (c) => typeof c[0] === "string" && /INSERT INTO sync_op_log/.test(c[0]),
    );
    expect(insertCall).toBeDefined();
    expect(insertCall![0]).toMatch(
      /ON CONFLICT \(user_id, idempotency_key\) DO NOTHING/,
    );
    expect(insertCall![0]).toMatch(/RETURNING id, server_ts/);
  });

  function routeQueries() {
    let nextId = 200;
    client.query.mockImplementation(async (sql: unknown) =>
      typeof sql === "string" && sql.includes("INSERT INTO sync_op_log")
        ? {
            rows: [{ id: String(nextId++), server_ts: new Date("2026-01-01") }],
          }
        : { rows: [] },
    );
  }

  const dedupSelects = () =>
    client.query.mock.calls.filter(
      (c) =>
        typeof c[0] === "string" && /SELECT[\s\S]*FROM sync_op_log/.test(c[0]),
    );

  it("батч із N опів робить рівно один дедуп-SELECT", async () => {
    routeQueries();
    const keys = ["n-1", "n-2", "n-3", "n-4", "n-5"];

    const res = makeRes();
    await syncV2Push(makeReq({ body: { ops: keys.map((k) => op(k)) } }), res);

    expect(res.body).toMatchObject({ accepted: keys.length });
    const selects = dedupSelects();
    expect(selects).toHaveLength(1);
    expect(selects[0]![0]).toMatch(/idempotency_key = ANY\(\$2::text\[\]\)/);
    expect(selects[0]![1]).toEqual(["u_1", keys]);
  });

  it("повтор ключа в одному пуші віддає рішення першого опа без другого apply", async () => {
    routeQueries();

    const res = makeRes();
    await syncV2Push(
      makeReq({ body: { ops: [op("same-key"), op("same-key")] } }),
      res,
    );

    expect(applyRoutineEntries).toHaveBeenCalledTimes(1);
    expect(
      client.query.mock.calls.filter(
        (c) =>
          typeof c[0] === "string" && c[0].includes("INSERT INTO sync_op_log"),
      ),
    ).toHaveLength(1);
    expect(res.body).toMatchObject({
      accepted: 2,
      last_op_id: 200,
      results: [
        { idempotency_key: "same-key", status: "applied" },
        { idempotency_key: "same-key", status: "applied" },
      ],
    });
    expect(dedupSelects()).toHaveLength(1);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// `sync_conflicts_total` (W4) — до цієї правки лічильник був оголошений у
// `obs/metrics/domain.ts`, але жоден код його не інкрементив, тож
// `sum by (module) (rate(sync_conflicts_total[1h]))` з runbook-у
// (`SyncConflictSpike`) завжди повертав порожній результат. Тести нижче
// доводять, що конфлікт реально росте лічильник — не просто повертає
// правильний HTTP-reason.
// ────────────────────────────────────────────────────────────────────────────

describe("syncV2Push · sync_conflicts_total observability (W4)", () => {
  function validOp(idempotency_key: string, table = "routine_entries") {
    return {
      table,
      op: "insert" as const,
      row: { id: "entry-1", title: "Morning" },
      client_ts: "2026-01-01T00:00:00.000Z",
      idempotency_key,
    };
  }

  async function conflictCount(module: string): Promise<number> {
    const metric = await syncConflictsTotal.get();
    const sample = metric.values.find((v) => v.labels["module"] === module);
    return sample?.value ?? 0;
  }

  function mockInsertPath(insertedId: string, serverTs: Date) {
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({
        rows: [{ id: insertedId, server_ts: serverTs }],
      })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT
  }

  it("зростає на 1 з label {module:'routine'}, коли apply-функція повертає lww_conflict", async () => {
    const before = await conflictCount("routine");

    applyRoutineEntries.mockResolvedValueOnce({
      status: "rejected",
      reason: "lww_conflict",
    });
    mockInsertPath("100", new Date("2026-01-01T00:00:05.000Z"));

    const req = makeReq({ body: { ops: [validOp("conflict-1")] } });
    await syncV2Push(req, makeRes());

    expect(await conflictCount("routine")).toBe(before + 1);
  });

  it("НЕ зростає для інших reject-причин (fk_violation)", async () => {
    const before = await conflictCount("routine");

    applyRoutineEntries.mockResolvedValueOnce({
      status: "rejected",
      reason: "fk_violation",
    });
    mockInsertPath("101", new Date("2026-01-01T00:00:05.000Z"));

    const req = makeReq({ body: { ops: [validOp("not-a-conflict")] } });
    await syncV2Push(req, makeRes());

    expect(await conflictCount("routine")).toBe(before);
  });

  it("НЕ подвоюється на duplicate-replay того самого lww_conflict-у", async () => {
    const before = await conflictCount("routine");

    // Реплей: idempotency_key вже є в sync_op_log зі status='rejected',
    // reject_reason='lww_conflict' — це шлях `dup.rows.length > 0`, не
    // свіжий виклик apply-функції.
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({
        rows: [
          {
            id: "99",
            status: "rejected",
            reject_reason: "lww_conflict",
            idempotency_key: "replay-of-conflict",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = makeReq({ body: { ops: [validOp("replay-of-conflict")] } });
    await syncV2Push(req, makeRes());

    expect(applyRoutineEntries).not.toHaveBeenCalled();
    expect(await conflictCount("routine")).toBe(before);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// syncV2Pull
// ────────────────────────────────────────────────────────────────────────────

describe("syncV2Pull · validation", () => {
  it("ValidationError на нечислове since → pool.query не викликається", async () => {
    const req = makeReq({ query: { since: "garbage" } });
    await expect(syncV2Pull(req, makeRes())).rejects.toMatchObject({
      name: "ValidationError",
    });
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("ValidationError на limit > MAX_LIMIT (500)", async () => {
    const req = makeReq({ query: { limit: "9999" } });
    await expect(syncV2Pull(req, makeRes())).rejects.toMatchObject({
      name: "ValidationError",
    });
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe("syncV2Pull · happy-path", () => {
  it("порожній результат → ops=[], next_cursor=null, default since=0/limit=100", async () => {
    // 1-й query — read; 2-й — audit insert у recordSyncV2.
    pool.query.mockResolvedValueOnce({ rows: [] });
    pool.query.mockResolvedValueOnce({ rows: [] });

    const req = makeReq();
    const res = makeRes();
    await syncV2Pull(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ops: [], next_cursor: null });

    // Перший виклик — читання sync_op_log (контракт цього тесту).
    const args = pool.query.mock.calls[0]![1] as unknown[];
    expect(args[0]).toBe("u_1");
    expect(args[1]).toBe(0); // default since
    expect(args[2]).toBeNull(); // origin device id missing
    expect(args[3]).toBe(100); // default limit
    // Без вотермарку курсор перескакує оп-и довгої транзакції (міграція 147).
    expect(pool.query.mock.calls[0]![0]).toContain(
      SYNC_OP_LOG_COMMITTED_WATERMARK_SQL,
    );
  });

  it("BIGINT id → number; ISO для timestamps; X-Origin-Device-Id як 3-й параметр", async () => {
    const ts1 = new Date("2026-01-01T00:00:00.000Z");
    const ts2 = new Date("2026-01-02T00:00:00.000Z");
    pool.query.mockResolvedValueOnce({
      rows: [
        {
          id: "9007199254740993", // bigint as string
          table_name: "routine_entries",
          op: "insert",
          row: { foo: "bar" },
          client_ts: ts1,
          server_ts: ts2,
          origin_device_id: "device-7",
        },
      ],
    });

    const req = makeReq({
      query: { since: "10", limit: "50" },
      headers: { "x-origin-device-id": "  device-A  " },
    });
    const res = makeRes();
    await syncV2Pull(req, res);

    const body = res.body as {
      ops: Array<{
        id: number;
        table: string;
        client_ts: string;
        server_ts: string;
      }>;
      next_cursor: number | null;
    };
    expect(typeof body.ops[0]!.id).toBe("number"); // coerced
    expect(body.ops[0]!.client_ts).toBe(ts1.toISOString());
    expect(body.ops[0]!.server_ts).toBe(ts2.toISOString());
    expect(body.next_cursor).toBeNull(); // 1 row < limit 50

    // Аргументи запиту: trimmed device id (без зовнішніх spaces).
    const args = pool.query.mock.calls[0]![1] as unknown[];
    expect(args[1]).toBe(10);
    expect(args[2]).toBe("device-A");
    expect(args[3]).toBe(50);
  });

  it("результат довжини limit → next_cursor = id останнього", async () => {
    const baseTs = new Date("2026-01-01T00:00:00.000Z");
    pool.query.mockResolvedValueOnce({
      rows: [
        {
          id: "100",
          table_name: "t",
          op: "insert",
          row: {},
          client_ts: baseTs,
          server_ts: baseTs,
          origin_device_id: null,
        },
        {
          id: "101",
          table_name: "t",
          op: "insert",
          row: {},
          client_ts: baseTs,
          server_ts: baseTs,
          origin_device_id: null,
        },
      ],
    });

    const req = makeReq({ query: { limit: "2" } });
    const res = makeRes();
    await syncV2Pull(req, res);
    const body = res.body as { next_cursor: number | null };
    expect(body.next_cursor).toBe(101);
  });

  describe("held_back: вотермарк притримав рядки (аудит sync #11)", () => {
    const flOnly = { floor_id: "0", id: null };

    it("остання сторінка, за вотермарком є рядки → held_back: true", async () => {
      pool.query.mockResolvedValueOnce({
        rows: [{ ...flOnly, held_back: true }],
      });
      const res = makeRes();
      await syncV2Pull(makeReq({ query: { since: "7" } }), res);
      expect(res.body).toEqual({ ops: [], next_cursor: null, held_back: true });
      expect(
        pool.query.mock.calls.filter(([sql]) =>
          String(sql).includes("FROM sync_op_log"),
        ),
      ).toHaveLength(1);
    });

    it("остання сторінка без притриманих рядків → поля held_back немає", async () => {
      pool.query.mockResolvedValueOnce({
        rows: [{ ...flOnly, held_back: false }],
      });
      const res = makeRes();
      await syncV2Pull(makeReq(), res);
      expect(res.body).toEqual({ ops: [], next_cursor: null });
      expect(
        pool.query.mock.calls.filter(([sql]) =>
          String(sql).includes("FROM sync_op_log"),
        ),
      ).toHaveLength(1);
    });
  });

  describe("байтовий бюджет сторінки (ADR-0105, rel-06)", () => {
    const ts = new Date("2026-01-01T00:00:00.000Z");
    const mkRow = (id: string) => ({
      id,
      table_name: "t",
      op: "insert",
      row: {},
      client_ts: ts,
      server_ts: ts,
      origin_device_id: null,
      row_bytes: 1000,
      // LEAD(id) — bigint, pg віддає string; null — кандидатів далі немає
      next_id: null as string | null,
    });

    it("запит несе бюджет 2 MiB 5-м параметром і міряє розмір у Postgres", async () => {
      pool.query.mockResolvedValueOnce({ rows: [] });
      await syncV2Pull(makeReq(), makeRes());
      const call = pool.query.mock.calls[0]!;
      expect((call[1] as unknown[])[4]).toBe(2_097_152);
      expect(call[0]).toContain("octet_length(row::text)");
      expect(call[0]).toContain("bytes_before < $5");
      // Без COUNT(*) OVER (): він буферизував би всю сторінку з payload-ами.
      expect(call[0]).not.toContain("COUNT(*) OVER");
      expect(call[0]).toContain("LEAD(id) OVER (ORDER BY id)");
    });

    it("env SYNC_V2_PULL_MAX_BYTES підміняє бюджет", async () => {
      const prev = env.SYNC_V2_PULL_MAX_BYTES;
      env.SYNC_V2_PULL_MAX_BYTES = 4096;
      try {
        pool.query.mockResolvedValueOnce({ rows: [] });
        await syncV2Pull(makeReq(), makeRes());
        expect((pool.query.mock.calls[0]![1] as unknown[])[4]).toBe(4096);
      } finally {
        env.SYNC_V2_PULL_MAX_BYTES = prev;
      }
    });

    it("обрізана бюджетом сторінка (за останнім збереженим є кандидат, limit 100) → next_cursor = id останнього", async () => {
      pool.query.mockResolvedValueOnce({
        rows: [
          { ...mkRow("7"), next_id: "8" },
          { ...mkRow("8"), next_id: "9" },
        ],
      });
      const res = makeRes();
      const before = (await syncPullTruncatedTotal.get()).values[0]?.value ?? 0;
      await syncV2Pull(makeReq({ query: { limit: "100" } }), res);
      const body = res.body as { ops: unknown[]; next_cursor: number | null };
      expect(body.ops).toHaveLength(2);
      expect(body.next_cursor).toBe(8);
      const after = (await syncPullTruncatedTotal.get()).values[0]!.value;
      expect(after).toBe(before + 1);
    });

    it("один оп понад бюджет віддається єдиним на сторінці з next_cursor", async () => {
      pool.query.mockResolvedValueOnce({
        rows: [{ ...mkRow("42"), row_bytes: 10_000_000, next_id: "43" }],
      });
      const res = makeRes();
      await syncV2Pull(makeReq({ query: { limit: "100" } }), res);
      const body = res.body as { ops: unknown[]; next_cursor: number | null };
      expect(body.ops).toHaveLength(1);
      expect(body.next_cursor).toBe(42);
    });

    it("сторінка під бюджетом і під limit → next_cursor = null (кінець журналу)", async () => {
      pool.query.mockResolvedValueOnce({
        rows: [
          { ...mkRow("1"), next_id: "2" },
          { ...mkRow("2"), next_id: null },
        ],
      });
      const res = makeRes();
      await syncV2Pull(makeReq({ query: { limit: "100" } }), res);
      expect(
        (res.body as { next_cursor: number | null }).next_cursor,
      ).toBeNull();
    });
  });

  it("DB-помилка → throw (request errorhandler-у віддасть 500)", async () => {
    pool.query.mockRejectedValueOnce(new Error("PG down"));
    const req = makeReq();
    const res = makeRes();
    await expect(syncV2Pull(req, res)).rejects.toThrow("PG down");
  });

  it("X-Origin-Device-Id зі string-ом > 64 chars обрізається до 64", async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    const longId = "x".repeat(120);
    const req = makeReq({ headers: { "x-origin-device-id": longId } });
    const res = makeRes();
    await syncV2Pull(req, res);

    const args = pool.query.mock.calls[0]![1] as unknown[];
    expect(typeof args[2]).toBe("string");
    expect((args[2] as string).length).toBe(64);
  });

  it("порожній X-Origin-Device-Id (whitespace-only) → null", async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    const req = makeReq({ headers: { "x-origin-device-id": "   " } });
    const res = makeRes();
    await syncV2Pull(req, res);
    const args = pool.query.mock.calls[0]![1] as unknown[];
    expect(args[2]).toBeNull();
  });
});

// ────────────────────────────────────────────────────────────────────────────
// syncV2Push · NULL-origin telemetry (origin-device-id rollout gate)
// ────────────────────────────────────────────────────────────────────────────
//
// Без `X-Origin-Device-Id` сервер кладе у `sync_op_log` row із
// `origin_device_id = NULL`. Pull-filter `WHERE origin_device_id IS
// DISTINCT FROM $3` для $3=NULL відсікає такі рядки повністю (PG:
// `NULL IS DISTINCT FROM NULL` = FALSE) — multi-device convergence
// silently broken. Counter `sync_op_log_null_origin_device_id_total`
// — це observability-gate для регресії, щоб alert спрацьовував
// до того, як клієнти почнуть масово втрачати ops через pull.

describe("syncV2Push · NULL origin-device-id telemetry", () => {
  async function readCounterValue(): Promise<number> {
    const { syncOpLogNullOriginDeviceIdTotal } =
      await import("../../obs/metrics.js");
    const metric = await syncOpLogNullOriginDeviceIdTotal.get();
    const sample = metric.values.find((v) => v.labels?.module === "v2");
    return sample?.value ?? 0;
  }

  function validOp(idempotency_key: string) {
    return {
      table: "routine_entries",
      op: "insert" as const,
      row: { id: "x" },
      client_ts: "2026-01-01T00:00:00.000Z",
      idempotency_key,
    };
  }

  it("не інкрементиться, коли клієнт прислав X-Origin-Device-Id", async () => {
    const before = await readCounterValue();

    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({
        rows: [{ id: "21", status: "applied", reject_reason: null }],
      }) // duplicate-replay (avoid actual INSERT path)
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = makeReq({
      body: { ops: [validOp("k-with-device")] },
      headers: { "x-origin-device-id": "device-A" },
    });
    const res = makeRes();
    await syncV2Push(req, res);

    const after = await readCounterValue();
    expect(after).toBe(before);
  });

  it("інкрементиться рівно ОДИН раз на push без X-Origin-Device-Id (per-request, не per-op)", async () => {
    const before = await readCounterValue();

    // Two-op push, both routed to duplicate-replay so we don't need
    // to mock the full INSERT path. Counter MUST be +1 (not +2 — the
    // signal is "client misconfigured", not "N ops were dropped"; per-
    // op increments would explode cardinality on a busy push).
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({
        rows: [{ id: "31", status: "applied", reject_reason: null }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "32", status: "applied", reject_reason: null }],
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = makeReq({
      body: { ops: [validOp("k-no-device-1"), validOp("k-no-device-2")] },
      // No `x-origin-device-id` header.
    });
    const res = makeRes();
    await syncV2Push(req, res);

    const after = await readCounterValue();
    expect(after).toBe(before + 1);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// data-17: `U+0000` / одинокий сурогат у `row` відсікається ДО apply.
// data-48: відхилений оп не зберігає payload у `sync_op_log.row`.
// ────────────────────────────────────────────────────────────────────────────

describe("syncV2Push · data-17 / data-48", () => {
  function op(
    idempotency_key: string,
    row: Record<string, unknown> = { id: "entry-1", title: "Morning" },
    overrides: Record<string, unknown> = {},
  ) {
    return {
      table: "routine_entries",
      op: "insert" as const,
      row,
      client_ts: "2026-01-01T00:00:00.000Z",
      idempotency_key,
      ...overrides,
    };
  }

  /** Відхилений оп: BEGIN, дедуп, SAVEPOINT op_log_write, INSERT, RELEASE, COMMIT. */
  function mockRejectedNoApplyPath(insertedId: string) {
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({
        rows: [
          { id: insertedId, server_ts: new Date("2026-01-01T00:00:05.000Z") },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }); // COMMIT
  }

  function mockAppliedPath(insertedId: string) {
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({
        rows: [
          { id: insertedId, server_ts: new Date("2026-01-01T00:00:05.000Z") },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT
  }

  function insertParams(): unknown[] {
    const call = client.query.mock.calls.find((c) =>
      /INSERT INTO sync_op_log/.test(String(c[0])),
    );
    expect(call).toBeDefined();
    return call![1] as unknown[];
  }

  const UNSTORABLE: ReadonlyArray<readonly [string, Record<string, unknown>]> =
    [
      ["U+0000 у значенні", { id: "e1", extra: "a\u0000b" }],
      ["U+0000 у ключі", { id: "e1", "bad\u0000key": "x" }],
      ["U+0000 у вкладеному обʼєкті", { id: "e1", meta: { deep: "a\u0000" } }],
      ["U+0000 у масиві", { id: "e1", tags: ["ok", "a\u0000b"] }],
      [
        "одинокий високий сурогат (назва, обрізана посеред емодзі)",
        { id: "e1", name: "Пробіжка \ud83c" },
      ],
      ["одинокий низький сурогат", { id: "e1", name: "\udfc3 біг" }],
    ];

  it.each(UNSTORABLE)(
    "%s: оп відхиляється до apply, доменний рядок не чіпаємо",
    async (_label, row) => {
      mockRejectedNoApplyPath("201");

      const res = makeRes();
      await syncV2Push(makeReq({ body: { ops: [op("bad-text", row)] } }), res);

      expect(applyRoutineEntries).not.toHaveBeenCalled();
      expect(res.body).toMatchObject({
        accepted: 0,
        last_op_id: 201,
        results: [
          {
            idempotency_key: "bad-text",
            status: "rejected",
            reason: "invalid_text_encoding",
          },
        ],
      });
      // Ні SAVEPOINT op_apply, ні глобального ROLLBACK: батч цілий.
      expect(client.query).not.toHaveBeenCalledWith("SAVEPOINT op_apply");
      expect(
        client.query.mock.calls.filter((c) => c[0] === "ROLLBACK"),
      ).toHaveLength(0);
      // Відхилений оп лишає в журналі лише ключ + причину (`row = {}`),
      // тож сам `U+0000` до jsonb не доходить і журнал не падає.
      const params = insertParams();
      expect(params[4]).toBe("{}");
      expect(params[7]).toBe("rejected");
      expect(params[8]).toBe("invalid_text_encoding");
    },
  );

  it("правильна пара сурогатів (емодзі) і кирилиця проходять до apply", async () => {
    mockAppliedPath("202");

    const res = makeRes();
    await syncV2Push(
      makeReq({
        body: { ops: [op("good-emoji", { id: "e1", name: "Пробіжка 🏃 ✓" })] },
      }),
      res,
    );

    expect(applyRoutineEntries).toHaveBeenCalledTimes(1);
    expect(res.body).toMatchObject({
      accepted: 1,
      results: [{ idempotency_key: "good-emoji", status: "applied" }],
    });
  });

  it("поганий оп не валить здорового сусіда з того ж батча", async () => {
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // user-lock sync_op_log (data-12)
      .mockResolvedValueOnce({ rows: [] }) // дедуп-SELECT батча
      // --- оп 1: відхилено до apply ---
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({
        rows: [{ id: "210", server_ts: new Date("2026-01-01T00:00:05Z") }],
      })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      // --- оп 2: застосовано ---
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT op_log_write
      .mockResolvedValueOnce({
        rows: [{ id: "211", server_ts: new Date("2026-01-01T00:00:06Z") }],
      })
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_log_write
      .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT op_apply
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const res = makeRes();
    await syncV2Push(
      makeReq({
        body: {
          ops: [
            op("poison", { id: "e1", x: "a\u0000b" }),
            op("healthy", { id: "e2", title: "ok" }),
          ],
        },
      }),
      res,
    );

    expect(applyRoutineEntries).toHaveBeenCalledTimes(1);
    expect(res.body).toMatchObject({
      accepted: 1,
      results: [
        { idempotency_key: "poison", status: "rejected" },
        { idempotency_key: "healthy", status: "applied" },
      ],
    });
  });

  it("відхилений apply-функцією оп (lww_conflict) не зберігає row", async () => {
    applyRoutineEntries.mockResolvedValueOnce({
      status: "rejected",
      reason: "lww_conflict",
    });
    mockAppliedPath("220");

    await syncV2Push(
      makeReq({
        body: { ops: [op("lww", { id: "e1", title: "x".repeat(5000) })] },
      }),
      makeRes(),
    );

    const params = insertParams();
    expect(params[4]).toBe("{}");
    expect(params[7]).toBe("rejected");
    expect(params[8]).toBe("lww_conflict");
  });

  it("застосований оп зберігає повний row (його читає pull)", async () => {
    mockAppliedPath("222");

    await syncV2Push(
      makeReq({ body: { ops: [op("kept", { id: "e1", title: "Morning" })] } }),
      makeRes(),
    );

    const params = insertParams();
    expect(JSON.parse(params[4] as string)).toEqual({
      id: "e1",
      title: "Morning",
    });
    expect(params[7]).toBe("applied");
  });
});
