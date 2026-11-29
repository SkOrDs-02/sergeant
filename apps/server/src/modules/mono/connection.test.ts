import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Request, Response } from "express";
import type { Mock } from "vitest";

// ── Mocks ────────────────────────────────────────────────────

vi.mock("../../db.js", () => ({
  query: vi.fn(),
  // `connectHandler` triggers `historyFetch.ts` via `setImmediate(...)`,
  // which calls `pool.query(...)` after the handler returns. The mock
  // pool resolves to an empty row-set so the deferred backfill is a no-op
  // (Vitest otherwise reports "No 'pool' export is defined" as an
  // unhandled exception even though every test itself passes).
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    // `connect` ставиться у beforeEach: клієнт транзакції запису `connect`
    // делегує у той самий `query`-мок (BEGIN/lock/COMMIT видно в `dbQuery`).
    connect: vi.fn(),
  },
}));

vi.mock("../../obs/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
  // T2 audit #10 — `historyFetch.ts` (called via `setImmediate` from
  // `connectHandler`) re-exports `redactKeyNames` / `redactPaths` for
  // ESLint-time PII discipline; mocking the logger without these breaks
  // module load with `No "redactKeyNames" export is defined`. Provide
  // empty arrays — they're not exercised by the connect/disconnect/
  // sync-state assertions, they only need to exist for the import to
  // resolve.
  redactKeyNames: [] as string[],
  redactPaths: [] as string[],
}));

vi.mock("../../obs/metrics.js", () => ({
  monoWebhookReceivedTotal: { inc: vi.fn() },
  monoWebhookDurationMs: { observe: vi.fn() },
}));

// `mockEnv` lives inside `vi.hoisted()` so it is initialised before the
// `vi.mock("../../env/env.js", …)` factory runs — `vi.mock` is hoisted to
// the top of the module by Vitest's transformer, so a plain top-level
// `const mockEnv = …` declaration is observed as TDZ inside the factory
// (`ReferenceError: Cannot access 'mockEnv' before initialization`).
const { mockEnv } = vi.hoisted(() => ({
  mockEnv: {
    MONO_WEBHOOK_ENABLED: true,
    MONO_TOKEN_ENC_KEY:
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    PUBLIC_API_BASE_URL: "https://api.example.com",
  },
}));

vi.mock("../../env/env.js", () => ({
  env: new Proxy(
    {},
    {
      get(_target, prop) {
        return (mockEnv as Record<string | symbol, unknown>)[prop];
      },
    },
  ),
}));

// Mock global fetch
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { query as _query } from "../../db.js";
import {
  connectHandler,
  disconnectHandler,
  syncStateHandler,
} from "./connection.js";
import {
  acquireBackfillLease,
  __resetBackfillLeases,
} from "./backfillGuard.js";
import { refreshJarsFromMono, __resetJarsRefreshThrottle } from "./jars.js";
import { pool as _pool } from "../../db.js";

const poolQuery = (_pool as unknown as { query: Mock }).query;

const dbQuery = _query as unknown as Mock;

// ── Helpers ──────────────────────────────────────────────────

interface TestResBody {
  ok?: boolean;
  error?: string;
  code?: string;
  status?: string;
  accountsCount?: number;
  webhookActive?: boolean;
  lastEventAt?: string | null;
  lastBackfillAt?: string | null;
  connectedAt?: string | null;
  upstream?: string;
}

interface TestRes {
  statusCode: number;
  body: TestResBody;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
}

function makeRes(): TestRes & Response {
  const res: TestRes = {
    statusCode: 200,
    body: {} as TestResBody,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload as TestResBody;
      return this;
    },
  };
  return res as TestRes & Response;
}

function makeReq(body?: unknown): Request {
  return {
    method: "POST",
    body: body ?? {},
    user: { id: "user_1" },
  } as unknown as Request;
}

function makeReqNoUser(body?: unknown): Request {
  return {
    method: "POST",
    body: body ?? {},
  } as unknown as Request;
}

// ── Tests ────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
  mockEnv.MONO_WEBHOOK_ENABLED = true;
  mockEnv.MONO_TOKEN_ENC_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  mockEnv.PUBLIC_API_BASE_URL = "https://api.example.com";
  (_pool as unknown as { connect: Mock }).connect.mockResolvedValue({
    query: (...args: unknown[]) => dbQuery(...args),
    release: vi.fn(),
  });
});

describe("connectHandler", () => {
  it("throws NotFoundError(404) when MONO_WEBHOOK_ENABLED is false", async () => {
    mockEnv.MONO_WEBHOOK_ENABLED = false;
    await expect(
      connectHandler(makeReq({ token: "valid_token_123" }), makeRes()),
    ).rejects.toMatchObject({ name: "NotFoundError", status: 404 });
  });

  it("throws UnauthorizedError(401) when user is not authenticated", async () => {
    await expect(
      connectHandler(makeReqNoUser({ token: "valid_token_123" }), makeRes()),
    ).rejects.toMatchObject({
      name: "UnauthorizedError",
      status: 401,
      code: "UNAUTHORIZED",
    });
  });

  it("throws ValidationError(400) for invalid or missing token", async () => {
    await expect(
      connectHandler(makeReq({ token: "" }), makeRes()),
    ).rejects.toMatchObject({
      name: "ValidationError",
      status: 400,
      code: "VALIDATION",
      message: "Invalid or missing token",
    });
  });

  it("undefined body: 400 ValidationError, не 500", async () => {
    const req = {
      method: "POST",
      user: { id: "user_1" },
    } as unknown as Request;
    await expect(connectHandler(req, makeRes())).rejects.toMatchObject({
      name: "ValidationError",
      status: 400,
    });
  });

  it("збій запису підключення після реєстрації вебхука: вебхук знімається, помилка летить далі", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ accounts: [] }),
      }) // client-info
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => "" }) // register
      .mockResolvedValueOnce({ ok: true, status: 200 }); // compensation
    dbQuery.mockResolvedValueOnce({ rows: [] }); // збережені id: порожньо
    dbQuery.mockRejectedValueOnce(new Error("db down"));

    await expect(
      connectHandler(makeReq({ token: "valid_token_123" }), makeRes()),
    ).rejects.toThrow("db down");

    expect(mockFetch).toHaveBeenCalledTimes(3);
    const [url, init] = mockFetch.mock.calls[2]!;
    expect(url).toBe("https://api.monobank.ua/personal/webhook");
    expect(JSON.parse((init as { body: string }).body)).toEqual({
      webHookUrl: "",
    });
  });

  it("throws AppError(401) when Monobank client-info returns 401", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => "Unauthorized",
    });

    let caught: unknown;
    try {
      await connectHandler(makeReq({ token: "bad_token_12345" }), makeRes());
    } catch (err) {
      caught = err;
    }

    // Upstream body ("Unauthorized") не має витікати до клієнта (може
    // містити internal details upstream-сервісу) — тільки нормалізований
    // message/code.
    expect(caught).toMatchObject({
      status: 401,
      message: "Invalid Monobank token",
      code: "MONO_TOKEN_INVALID",
    });
  });

  it("connects successfully: calls Monobank, upserts connection + accounts", async () => {
    const accounts = [
      { id: "acc_1", currencyCode: 980, balance: 100000 },
      { id: "acc_2", currencyCode: 840, balance: 5000 },
    ];

    // client-info success
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ accounts }),
    });

    // webhook register success
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({}),
    });

    // DB upserts: connection + 2 accounts
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    const res = makeRes();
    await connectHandler(makeReq({ token: "valid_personal_token_12345" }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe("active");
    expect(res.body.accountsCount).toBe(2);

    // 1 читання збережених id (історія іншого клієнта) + BEGIN + advisory-лок
    // + повторне читання id під локом + 1 connection upsert + 2 account
    // upserts + COMMIT = 8 DB calls
    expect(dbQuery).toHaveBeenCalledTimes(8);
    const sqls = dbQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls[1]).toBe("BEGIN");
    expect(sqls[2]).toMatch(/pg_advisory_xact_lock\(hashtext\('mono_user'\)/);
    expect(sqls[sqls.length - 1]).toBe("COMMIT");

    // Verify webhook registration was called
    expect(mockFetch).toHaveBeenCalledTimes(2);
    const webhookCall = mockFetch.mock.calls[1]!;
    expect(webhookCall[0]!).toBe("https://api.monobank.ua/personal/webhook");
  });

  it("повторний connect: скасовує старий бекфіл (старий токен) і запускає новий з новим токеном", async () => {
    __resetBackfillLeases();
    // Старий бекфіл ще йде: він тримає оренду й токен із замикання.
    const oldLease = acquireBackfillLease("user_1")!;
    expect(oldLease.aborted).toBe(false);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ accounts: [{ id: "acc_1", currencyCode: 980 }] }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });
    poolQuery.mockClear();

    const res = makeRes();
    await connectHandler(makeReq({ token: "valid_personal_token_12345" }), res);
    expect(res.statusCode).toBe(200);

    // Старий запуск скасовано, оренда звільнена.
    expect(oldLease.aborted).toBe(true);

    // Новий запуск стартував (не `skipped_busy`): він перечитує токен
    // підключення з БД, тобто бере НОВИЙ токен, а не замикання старого.
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(poolQuery).toHaveBeenCalledWith(
      expect.stringContaining("SELECT token_ciphertext"),
      ["user_1"],
    );
    __resetBackfillLeases();
  });

  it("після connect банки вважаються свіжими: перше читання jars не йде в client-info вдруге", async () => {
    __resetBackfillLeases();
    __resetJarsRefreshThrottle();
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ accounts: [{ id: "acc_1", currencyCode: 980 }] }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    await connectHandler(
      makeReq({ token: "valid_personal_token_12345" }),
      makeRes(),
    );
    expect(mockFetch).toHaveBeenCalledTimes(2);

    await refreshJarsFromMono("user_1");
    expect(mockFetch).toHaveBeenCalledTimes(2);
    __resetBackfillLeases();
    __resetJarsRefreshThrottle();
  });

  it("connects successfully: also upserts jars from client-info (goal-progress-auto-sync)", async () => {
    const accounts = [{ id: "acc_1", currencyCode: 980, balance: 100000 }];
    const jars = [
      {
        id: "jar_1",
        title: "На відпустку",
        currencyCode: 980,
        balance: 50000,
        goal: 200000,
      },
    ];

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ accounts, jars }),
    });
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({}),
    });
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    const res = makeRes();
    await connectHandler(makeReq({ token: "valid_personal_token_12345" }), res);

    expect(res.statusCode).toBe(200);
    // 1 connection upsert + 1 account upsert + 1 jar upsert
    // + 1 прибирання закритих банок (data-33)
    // + 1 реконсиляція заглушок-привидів (міграція 119)
    // + 1 читання збережених id (історія іншого клієнта) + те саме під локом
    // + BEGIN + advisory-лок + COMMIT = 10 DB calls
    expect(dbQuery).toHaveBeenCalledTimes(10);
    const jarUpsertCall = dbQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO mono_jar"),
    );
    expect(jarUpsertCall).toBeDefined();
    expect(jarUpsertCall![1]).toEqual([
      "user_1",
      "jar_1",
      null,
      "На відпустку",
      null,
      980,
      50000,
      200000,
    ]);
  });

  it("connects successfully with no jars in client-info: no jar upsert call", async () => {
    const accounts = [{ id: "acc_1", currencyCode: 980, balance: 100000 }];
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ accounts }),
    });
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({}),
    });
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    const res = makeRes();
    await connectHandler(makeReq({ token: "valid_personal_token_12345" }), res);

    expect(res.statusCode).toBe(200);
    const jarUpsertCall = dbQuery.mock.calls.find((c) =>
      String(c[0]).includes("INSERT INTO mono_jar"),
    );
    expect(jarUpsertCall).toBeUndefined();
  });

  it("connect with explicit empty jars[]: prunes all jars; without jars field: no DELETE", async () => {
    const accounts = [{ id: "acc_1", currencyCode: 980, balance: 100000 }];
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ accounts, jars: [] }),
    });
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    await connectHandler(
      makeReq({ token: "valid_personal_token_12345" }),
      makeRes(),
    );
    const del = dbQuery.mock.calls.find((c) =>
      String(c[0]).includes("DELETE FROM mono_jar"),
    );
    expect(del?.[1]).toEqual(["user_1", []]);

    dbQuery.mockClear();
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ accounts }),
    });
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    await connectHandler(
      makeReq({ token: "valid_personal_token_12345" }),
      makeRes(),
    );
    expect(
      dbQuery.mock.calls.some((c) =>
        String(c[0]).includes("DELETE FROM mono_jar"),
      ),
    ).toBe(false);
  });

  describe("історія іншого клієнта (MONO_HISTORY_FROM_OTHER_CLIENT)", () => {
    function clientInfoOk(body: unknown) {
      mockFetch.mockResolvedValueOnce({ ok: true, json: async () => body });
    }

    it("рахунки не перетинаються зі збереженими: 409, нічого не пишемо, вебхук не реєструємо", async () => {
      clientInfoOk({
        accounts: [{ id: "new_acc" }],
        jars: [{ id: "new_jar" }],
      });
      dbQuery.mockResolvedValueOnce({
        rows: [{ id: "old_acc" }, { id: "old_jar" }],
      });

      let caught: unknown;
      try {
        await connectHandler(
          makeReq({ token: "valid_personal_token_12345" }),
          makeRes(),
        );
      } catch (err) {
        caught = err;
      }

      expect(caught).toMatchObject({
        status: 409,
        code: "MONO_HISTORY_FROM_OTHER_CLIENT",
      });
      expect((caught as Error).message).toMatch(/історія іншого підключення/);
      // Лише client-info: реєстрації вебхука не було.
      expect(mockFetch).toHaveBeenCalledTimes(1);
      // Лише одне читання збережених id: жодного INSERT/UPSERT.
      expect(dbQuery).toHaveBeenCalledTimes(1);
      expect(String(dbQuery.mock.calls[0]![0])).toMatch(/^\s*SELECT/);
    });

    it("client-info без рахунків і банок за наявної історії: 502 MONO_UPSTREAM_EMPTY, не 409, нічого не пишемо", async () => {
      clientInfoOk({ accounts: [], jars: [] });
      dbQuery.mockResolvedValueOnce({ rows: [{ id: "old_acc" }] });

      let caught: unknown;
      try {
        await connectHandler(
          makeReq({ token: "valid_personal_token_12345" }),
          makeRes(),
        );
      } catch (err) {
        caught = err;
      }

      expect(caught).toMatchObject({
        status: 502,
        code: "MONO_UPSTREAM_EMPTY",
        message: "Monobank не повернув рахунки. Спробуй трохи пізніше.",
      });
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(dbQuery).toHaveBeenCalledTimes(1);
    });

    it("історія змінилась між перевіркою і записом: під локом 409, відкат і вебхук знімається", async () => {
      clientInfoOk({ accounts: [{ id: "new_acc" }] });
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) // register
        .mockResolvedValueOnce({ ok: true, status: 200 }); // compensation
      dbQuery.mockResolvedValueOnce({ rows: [] }); // перша перевірка: порожньо
      dbQuery.mockResolvedValueOnce({}); // BEGIN
      dbQuery.mockResolvedValueOnce({}); // lock
      dbQuery.mockResolvedValueOnce({ rows: [{ id: "old_acc" }] }); // під локом
      dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

      await expect(
        connectHandler(
          makeReq({ token: "valid_personal_token_12345" }),
          makeRes(),
        ),
      ).rejects.toMatchObject({
        status: 409,
        code: "MONO_HISTORY_FROM_OTHER_CLIENT",
      });
      const sqls = dbQuery.mock.calls.map((c) => String(c[0]));
      expect(sqls).toContain("ROLLBACK");
      expect(sqls.some((q) => /INSERT INTO mono_connection/.test(q))).toBe(
        false,
      );
      expect(
        JSON.parse((mockFetch.mock.calls[2]![1] as { body: string }).body),
      ).toEqual({
        webHookUrl: "",
      });
    });

    it("рахунки перетинаються (перевипуск токена того самого клієнта): connect проходить", async () => {
      clientInfoOk({ accounts: [{ id: "old_acc" }, { id: "extra_acc" }] });
      mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
      dbQuery.mockResolvedValueOnce({ rows: [{ id: "old_acc" }] });
      dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

      const res = makeRes();
      await connectHandler(
        makeReq({ token: "valid_personal_token_12345" }),
        res,
      );
      expect(res.statusCode).toBe(200);
    });

    it("перетин лише по банках теж вважається тим самим клієнтом", async () => {
      clientInfoOk({ accounts: [{ id: "x" }], jars: [{ id: "old_jar" }] });
      mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
      dbQuery.mockResolvedValueOnce({ rows: [{ id: "old_jar" }] });
      dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

      const res = makeRes();
      await connectHandler(
        makeReq({ token: "valid_personal_token_12345" }),
        res,
      );
      expect(res.statusCode).toBe(200);
    });
  });

  it("throws ExternalServiceError(502) when webhook registration fails", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }); // збережені id: порожньо
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ accounts: [] }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: async () => "Internal Server Error",
      });

    let caught: unknown;
    try {
      await connectHandler(
        makeReq({ token: "valid_personal_token_12345" }),
        makeRes(),
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toMatchObject({
      name: "ExternalServiceError",
      status: 502,
      code: "MONO_UPSTREAM_ERROR",
    });
    expect((caught as Error).message).toMatch(/register webhook/i);
    // Сирий upstream-боді ("Internal Server Error") не повертаємо клієнту.
    expect((caught as Error).message).not.toContain("Internal Server Error");
  });

  it("throws AppError(504) when client-info fetch times out", async () => {
    mockFetch.mockRejectedValueOnce(
      new DOMException("signal timed out", "TimeoutError"),
    );

    let caught: unknown;
    try {
      await connectHandler(
        makeReq({ token: "valid_personal_token_12345" }),
        makeRes(),
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toMatchObject({ status: 504, code: "MONO_TIMEOUT" });
    expect((caught as Error).message).toMatch(/не відповідає/i);
  });

  it("throws AppError(504) when webhook registration fetch times out", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }); // збережені id: порожньо
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ accounts: [] }),
      })
      .mockRejectedValueOnce(
        new DOMException("signal timed out", "TimeoutError"),
      );

    let caught: unknown;
    try {
      await connectHandler(
        makeReq({ token: "valid_personal_token_12345" }),
        makeRes(),
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toMatchObject({ status: 504, code: "MONO_TIMEOUT" });
    expect((caught as Error).message).toMatch(/не відповідає/i);
  });
});

describe("disconnectHandler", () => {
  it("throws NotFoundError(404) when MONO_WEBHOOK_ENABLED is false", async () => {
    mockEnv.MONO_WEBHOOK_ENABLED = false;
    await expect(disconnectHandler(makeReq(), makeRes())).rejects.toMatchObject(
      { name: "NotFoundError", status: 404 },
    );
  });

  it("throws UnauthorizedError(401) when user is not authenticated", async () => {
    await expect(
      disconnectHandler(makeReqNoUser(), makeRes()),
    ).rejects.toMatchObject({
      name: "UnauthorizedError",
      status: 401,
      code: "UNAUTHORIZED",
    });
  });

  it("не-2xx на зняття вебхука: попередження без токена і тіла, підключення все одно видаляється", async () => {
    const { encryptToken } = await import("./crypto.js");
    const { logger } = await import("../../obs/logger.js");
    const enc = encryptToken(
      "secret_token_value_xyz",
      mockEnv.MONO_TOKEN_ENC_KEY,
    );
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          token_ciphertext: enc.ciphertext,
          token_iv: enc.iv,
          token_tag: enc.tag,
        },
      ],
    });
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      text: async () => "bank internal body",
    });
    dbQuery.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await disconnectHandler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    const warns = (logger.warn as unknown as Mock).mock.calls.map((c) =>
      JSON.stringify(c[0]),
    );
    const w = warns.find((x) => x.includes("mono_webhook_unregister_failed"));
    expect(w).toBeDefined();
    expect(w).toContain("500");
    expect(w).not.toContain("secret_token_value_xyz");
    expect(w).not.toContain("bank internal body");
    expect(dbQuery).toHaveBeenCalledTimes(2);
  });

  it("disconnects: decrypts token, unregisters webhook, deletes connection", async () => {
    // Import crypto to create a real encrypted token for the mock row
    const { encryptToken } = await import("./crypto.js");
    const enc = encryptToken(
      "test_token_for_disconnect",
      mockEnv.MONO_TOKEN_ENC_KEY,
    );

    // SELECT token data
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          token_ciphertext: enc.ciphertext,
          token_iv: enc.iv,
          token_tag: enc.tag,
        },
      ],
    });

    // Unregister webhook fetch
    mockFetch.mockResolvedValueOnce({ ok: true });

    // DELETE connection
    dbQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const res = makeRes();
    await disconnectHandler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);

    // Verify unregister call with empty webHookUrl
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const unregisterCall = mockFetch.mock.calls[0]!;
    expect(unregisterCall[0]!).toBe("https://api.monobank.ua/personal/webhook");
    const body = JSON.parse(unregisterCall[1]!.body as string);
    expect(body.webHookUrl).toBe("");
  });

  it("still deletes connection even if unregister fails", async () => {
    const { encryptToken } = await import("./crypto.js");
    const enc = encryptToken(
      "test_token_for_disconnect",
      mockEnv.MONO_TOKEN_ENC_KEY,
    );

    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          token_ciphertext: enc.ciphertext,
          token_iv: enc.iv,
          token_tag: enc.tag,
        },
      ],
    });

    mockFetch.mockRejectedValueOnce(new Error("network error"));

    dbQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const res = makeRes();
    await disconnectHandler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
  });
});

describe("syncStateHandler", () => {
  it("throws NotFoundError(404) when MONO_WEBHOOK_ENABLED is false", async () => {
    mockEnv.MONO_WEBHOOK_ENABLED = false;
    await expect(syncStateHandler(makeReq(), makeRes())).rejects.toMatchObject({
      name: "NotFoundError",
      status: 404,
    });
  });

  it("returns disconnected status when no connection exists", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });

    const req = { method: "GET", user: { id: "user_1" } } as unknown as Request;
    const res = makeRes();
    await syncStateHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe("disconnected");
    expect(res.body.webhookActive).toBe(false);
    expect(res.body.accountsCount).toBe(0);
  });

  it("returns active status with account count from DB", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          status: "active",
          webhook_registered_at: "2026-04-25T10:00:00Z",
          last_event_at: "2026-04-25T12:00:00Z",
          last_backfill_at: null,
        },
      ],
    });
    dbQuery.mockResolvedValueOnce({ rows: [{ count: "3" }] });

    const req = { method: "GET", user: { id: "user_1" } } as unknown as Request;
    const res = makeRes();
    await syncStateHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe("active");
    expect(res.body.webhookActive).toBe(true);
    expect(res.body.lastEventAt).toBe("2026-04-25T12:00:00Z");
    expect(res.body.accountsCount).toBe(3);

    // Лічильник має рахувати рівно те, що віддає `/api/mono/accounts`.
    // Заглушки під банки (`is_jar`, міграція 119) звідти виключені, тож
    // без цього ж фільтра «підключено N рахунків» показувало б більше
    // рахунків, ніж є в списку.
    const countSql = String(dbQuery.mock.calls[1]![0]);
    expect(countSql).toContain("FROM mono_account");
    expect(countSql).toContain("is_jar = FALSE");
  });

  it("coerces pg Date objects to ISO strings (TIMESTAMPTZ columns)", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          status: "active",
          webhook_registered_at: new Date("2026-04-25T10:00:00Z"),
          last_event_at: new Date("2026-04-25T12:00:00Z"),
          last_backfill_at: new Date("2026-04-26T08:30:00Z"),
        },
      ],
    });
    dbQuery.mockResolvedValueOnce({ rows: [{ count: "5" }] });

    const req = { method: "GET", user: { id: "user_1" } } as unknown as Request;
    const res = makeRes();
    await syncStateHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe("active");
    expect(res.body.webhookActive).toBe(true);
    expect(res.body.lastEventAt).toBe("2026-04-25T12:00:00.000Z");
    expect(res.body.lastBackfillAt).toBe("2026-04-26T08:30:00.000Z");
    expect(res.body.accountsCount).toBe(5);
  });

  // Картка хаба «Три факти з історії банку» рахує тиждень від підключення.
  // Мітка жила лише в localStorage пристрою, що підключав, тож ноутбук
  // після телефона картки не бачив. `created_at` рядка upsert у `connect`
  // не чіпає, а `disconnect` видаляє рядок: це момент поточного підключення.
  it("віддає connectedAt з created_at рядка підключення", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          status: "active",
          webhook_registered_at: new Date("2026-04-25T10:00:00Z"),
          last_event_at: null,
          last_backfill_at: null,
          created_at: new Date("2026-04-20T07:15:00Z"),
        },
      ],
    });
    dbQuery.mockResolvedValueOnce({ rows: [{ count: "1" }] });

    const req = { method: "GET", user: { id: "user_1" } } as unknown as Request;
    const res = makeRes();
    await syncStateHandler(req, res);

    expect(res.body.connectedAt).toBe("2026-04-20T07:15:00.000Z");
    expect(String(dbQuery.mock.calls[0]![0])).toContain("created_at");
  });

  it("connectedAt = null, коли підключення немає", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });

    const req = { method: "GET", user: { id: "user_1" } } as unknown as Request;
    const res = makeRes();
    await syncStateHandler(req, res);

    expect(res.body.connectedAt).toBeNull();
  });
});

// ── Перевірка живості токена (міграція 120) ──────────────────────────────
//
// Спіймано на беті 2026-08-10: тестер відкликав токен у Monobank, а
// `sync-state` — суто читач бази — далі бадьоро віддавав `active` з
// пʼятьма рахунками. Наш рядок про відкликання не знає ніколи, бо Mono
// нам про це не повідомляє: вебхук просто замовкає.
//
// Гейт `token_check_due` рахує САМ SQL, тож тести підставляють його
// прямо в рядок — так само, як його поверне Postgres.
describe("syncStateHandler — hasStoredHistory", () => {
  const req = { method: "GET", user: { id: "user_1" } } as unknown as Request;

  it("відключено, історія є: disconnected + hasStoredHistory=true", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }); // немає mono_connection
    dbQuery.mockResolvedValueOnce({ rows: [{ has_history: true }] });
    const res = makeRes();
    await syncStateHandler(req, res);
    expect(res.body.status).toBe("disconnected");
    expect(res.body.accountsCount).toBe(0);
    expect((res.body as { hasStoredHistory?: boolean }).hasStoredHistory).toBe(
      true,
    );
  });

  it("відключено, історії немає: hasStoredHistory=false", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });
    dbQuery.mockResolvedValueOnce({ rows: [{ has_history: false }] });
    const res = makeRes();
    await syncStateHandler(req, res);
    expect((res.body as { hasStoredHistory?: boolean }).hasStoredHistory).toBe(
      false,
    );
  });

  it("збій службового читання не валить відповідь: поле відсутнє", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });
    dbQuery.mockRejectedValueOnce(new Error("db down"));
    const res = makeRes();
    await syncStateHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe("disconnected");
    expect("hasStoredHistory" in res.body).toBe(false);
  });

  it("підключено: hasStoredHistory береться з того ж запиту, що й accountsCount", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          status: "active",
          webhook_registered_at: "2026-04-25T10:00:00Z",
          last_event_at: "2026-04-25T12:00:00Z",
          last_backfill_at: null,
        },
      ],
    });
    dbQuery.mockResolvedValueOnce({
      rows: [{ count: "2", has_history: true }],
    });
    const res = makeRes();
    await syncStateHandler(req, res);
    expect(res.body.accountsCount).toBe(2);
    expect((res.body as { hasStoredHistory?: boolean }).hasStoredHistory).toBe(
      true,
    );
  });
});

describe("syncStateHandler — перевірка живості токена", () => {
  const CONN_BASE = {
    status: "active",
    webhook_registered_at: "2026-04-25T10:00:00Z",
    last_event_at: null,
    last_backfill_at: null,
  };

  function makeGetReq(): Request {
    return { method: "GET", user: { id: "user_1" } } as unknown as Request;
  }

  /**
   * Рядок токена, який `decryptAndLazyReencrypt` розшифрує без побічних
   * ефектів. `token_key_version: 1` тут обовʼязковий: при `NULL` рядок
   * вважається легасі-форматом, і читач дописує лінивий re-encrypt —
   * зайвий UPDATE, який зʼїв би наступний `mockResolvedValueOnce` і зсунув
   * усю чергу моків. Заглушки з порожніх буферів не годяться взагалі:
   * розшифрування падає, перевірка мовчки йде в catch, і тест «на 401»
   * зеленів би, ніколи не дійшовши до fetch.
   */
  async function tokenRow() {
    const { encryptToken } = await import("./crypto.js");
    const enc = encryptToken("token_for_probe", mockEnv.MONO_TOKEN_ENC_KEY);
    return {
      token_ciphertext: enc.ciphertext,
      token_iv: enc.iv,
      token_tag: enc.tag,
      token_key_version: 1,
    };
  }

  it("не ходить у Monobank, поки SQL не сказав `token_check_due`", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ ...CONN_BASE, token_check_due: false }],
    });
    dbQuery.mockResolvedValueOnce({ rows: [{ count: "5" }] });

    const res = makeRes();
    await syncStateHandler(makeGetReq(), res);

    expect(mockFetch).not.toHaveBeenCalled();
    expect(res.body.status).toBe("active");
  });

  it("на 401 від Monobank ставить `invalid` у БД і у відповіді", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ ...CONN_BASE, token_check_due: true }],
    });
    // Читання токена для перевірки.
    dbQuery.mockResolvedValueOnce({ rows: [await tokenRow()] });
    mockFetch.mockResolvedValueOnce({ ok: false, status: 401 });
    dbQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE → invalid
    dbQuery.mockResolvedValueOnce({ rows: [{ count: "5" }] });

    const res = makeRes();
    await syncStateHandler(makeGetReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe("invalid");
    // `webhookActive` мусить впасти разом зі статусом — інакше UI малює
    // зелену крапку «Webhook активний» над мертвим підключенням.
    expect(res.body.webhookActive).toBe(false);

    const updates = dbQuery.mock.calls
      .map((c) => String(c[0]))
      .filter((sql) => sql.includes("UPDATE mono_connection"));
    expect(updates.some((sql) => sql.includes("status = 'invalid'"))).toBe(
      true,
    );
  });

  it("на 429 лишає статус недоторканим, але стямпує вікно троттлінга", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ ...CONN_BASE, token_check_due: true }],
    });
    dbQuery.mockResolvedValueOnce({ rows: [await tokenRow()] });
    mockFetch.mockResolvedValueOnce({ ok: false, status: 429 });
    dbQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE → лише стамп
    dbQuery.mockResolvedValueOnce({ rows: [{ count: "5" }] });

    const res = makeRes();
    await syncStateHandler(makeGetReq(), res);

    // 429 означає «спитали зарано», а не «токен мертвий». Відрізати людину
    // від банку через власний ліміт запитів — найгірший з можливих виходів.
    expect(res.body.status).toBe("active");

    const updates = dbQuery.mock.calls
      .map((c) => String(c[0]))
      .filter((sql) => sql.includes("UPDATE mono_connection"));
    expect(updates).toHaveLength(1);
    expect(updates[0]).toContain("last_token_check_at = NOW()");
    expect(updates[0]).not.toContain("status =");
  });

  it("падіння перевірки не ламає відповідь", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ ...CONN_BASE, token_check_due: true }],
    });
    dbQuery.mockResolvedValueOnce({ rows: [await tokenRow()] });
    mockFetch.mockRejectedValueOnce(new Error("TimeoutError"));
    dbQuery.mockResolvedValueOnce({ rows: [{ count: "5" }] });

    const res = makeRes();
    await syncStateHandler(makeGetReq(), res);

    // Обірвана мережа до Monobank не має перетворювати екран Налаштувань
    // на 500 — це службова перевірка, а не суть запиту.
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe("active");
    expect(res.body.accountsCount).toBe(5);
  });
});
