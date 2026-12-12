import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Request, Response } from "express";
import type { Mock } from "vitest";

vi.mock("../../db.js", () => ({
  query: vi.fn(),
}));

vi.mock("../../env/env.js", () => ({
  env: {
    MONO_TOKEN_ENC_KEY: undefined as string | undefined,
    MONO_WEBHOOK_ENABLED: true,
  },
}));

vi.mock("../../lib/bankProxy.js", () => ({
  bankProxyFetch: vi.fn(),
}));

vi.mock("../../obs/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// H4 Phase 2: backfill reads tokens through `tokenStore.ts` (KeyRing-aware
// decrypt + lazy re-encrypt) instead of the raw `crypto.ts::decryptToken`.
// `monoKeyRing` returns a truthy ring only when the env key is set, mirroring
// production; `decryptAndLazyReencrypt` yields the plaintext token.
vi.mock("./tokenStore.js", () => ({
  monoKeyRing: vi.fn(() =>
    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY
      ? { current: { version: 1, key: Buffer.alloc(32) } }
      : null,
  ),
  decryptAndLazyReencrypt: vi.fn(),
}));

import { query as _query } from "../../db.js";
import { env } from "../../env/env.js";
import { bankProxyFetch as _bankProxyFetch } from "../../lib/bankProxy.js";
import { decryptAndLazyReencrypt as _decryptAndLazyReencrypt } from "./tokenStore.js";
import {
  backfillHandler,
  backfillProgressHandler,
  __setBackfillSleep,
  __getActiveBackfills,
  __setBackfillProgress,
} from "./backfill.js";
import {
  abortBackfill,
  acquireBackfillLease,
  __resetBackfillLeases,
} from "./backfillGuard.js";

const queryMock = _query as unknown as Mock;
const bankProxyFetch = _bankProxyFetch as unknown as Mock;
const decryptToken = _decryptAndLazyReencrypt as unknown as Mock;

interface TestRes {
  statusCode: number;
  body: unknown;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
}

function makeRes(): TestRes & Response {
  const res: TestRes = {
    statusCode: 200,
    body: {},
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

function makeReq(userId = "user_1"): Request {
  return {
    method: "POST",
    body: {},
    user: { id: userId },
  } as unknown as Request;
}

beforeEach(() => {
  vi.clearAllMocks();
  __setBackfillSleep(async () => {});
  __getActiveBackfills().clear();
  __resetBackfillLeases();
  (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
    undefined;
});

describe("backfillHandler", () => {
  it("returns 401 if no user", async () => {
    const res = makeRes();
    await backfillHandler({ body: {} } as unknown as Request, res);
    expect(res.statusCode).toBe(401);
  });

  it("returns 429 if backfill already in progress", async () => {
    __getActiveBackfills().set("user_1", true);

    await expect(backfillHandler(makeReq(), makeRes())).rejects.toMatchObject({
      status: 429,
      code: "RATE_LIMIT",
      message: "Backfill already in progress",
    });
  });

  it("lets the legacy active-backfills view clear a user with set(false)", async () => {
    const active = __getActiveBackfills();
    active.set("user_1", true);
    expect(__getActiveBackfills().has("user_1")).toBe(true);

    active.set("user_1", false);

    expect(__getActiveBackfills().has("user_1")).toBe(false);
  });

  it("returns 400 if no connection", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await backfillHandler(makeReq(), res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      error: "No Monobank connection or decryption failed",
    });
  });

  it("returns 400 if MONO_TOKEN_ENC_KEY missing", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          token_ciphertext: Buffer.from("ct"),
          token_iv: Buffer.from("iv"),
          token_tag: Buffer.from("tag"),
        },
      ],
    });

    const res = makeRes();
    await backfillHandler(makeReq(), res);
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 if token decrypt throws", async () => {
    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockRejectedValueOnce(new Error("bad auth tag"));
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          token_ciphertext: Buffer.from("ct"),
          token_iv: Buffer.from("iv"),
          token_tag: Buffer.from("tag"),
        },
      ],
    });

    const res = makeRes();
    await backfillHandler(makeReq(), res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      error: "No Monobank connection or decryption failed",
    });
  });

  it("returns 400 if no accounts to backfill", async () => {
    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockReturnValue("test-token");

    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: Buffer.from("ct"),
            token_iv: Buffer.from("iv"),
            token_tag: Buffer.from("tag"),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }); // no accounts

    const res = makeRes();
    await backfillHandler(makeReq(), res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "No accounts to backfill" });
  });

  it("starts backfill and responds immediately", async () => {
    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockReturnValue("test-token");

    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: Buffer.from("ct"),
            token_iv: Buffer.from("iv"),
            token_tag: Buffer.from("tag"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ mono_account_id: "acc1" }],
      })
      .mockResolvedValue({ rows: [] });

    bankProxyFetch.mockResolvedValue({
      status: 200,
      body: JSON.stringify([
        {
          id: "tx1",
          time: Math.floor(Date.now() / 1000) - 100,
          amount: -1000,
          operationAmount: -1000,
          currencyCode: 980,
        },
      ]),
    });

    const res = makeRes();
    await backfillHandler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ status: "started", accountsCount: 1 });

    await new Promise((r) => setTimeout(r, 100));

    expect(bankProxyFetch).toHaveBeenCalled();
    const call = bankProxyFetch!.mock.calls[0]![0];
    expect(call.upstream).toBe("monobank");
    expect(call.path).toContain("/personal/statement/acc1/");
  });

  it("guard releases after backfill completes", async () => {
    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockReturnValue("test-token");

    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: Buffer.from("ct"),
            token_iv: Buffer.from("iv"),
            token_tag: Buffer.from("tag"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ mono_account_id: "acc1" }],
      })
      .mockResolvedValue({ rows: [] });

    bankProxyFetch.mockResolvedValue({
      status: 200,
      body: JSON.stringify([]),
    });

    const res = makeRes();
    await backfillHandler(makeReq(), res);

    expect(__getActiveBackfills().has("user_1")).toBe(true);

    await new Promise((r) => setTimeout(r, 100));

    expect(__getActiveBackfills().has("user_1")).toBe(false);
  });

  it("UPSERT query includes ON CONFLICT", async () => {
    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockReturnValue("test-token");

    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: Buffer.from("ct"),
            token_iv: Buffer.from("iv"),
            token_tag: Buffer.from("tag"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ mono_account_id: "acc1" }],
      })
      .mockResolvedValue({ rows: [] });

    bankProxyFetch.mockResolvedValue({
      status: 200,
      body: JSON.stringify([
        {
          id: "tx_dup",
          time: Math.floor(Date.now() / 1000) - 100,
          amount: -500,
          operationAmount: -500,
          currencyCode: 980,
        },
      ]),
    });

    const res = makeRes();
    await backfillHandler(makeReq(), res);
    await new Promise((r) => setTimeout(r, 100));

    const upsertCalls = queryMock.mock.calls.filter(
      (c: unknown[]) =>
        typeof c[0] === "string" && (c[0] as string).includes("ON CONFLICT"),
    );
    expect(upsertCalls.length).toBeGreaterThan(0);
    // Рядок виписки воскрешає позначену скасованою операцію.
    expect(String(upsertCalls[0]![0])).toMatch(/deleted_at = NULL/);
    // Пізній hold-знімок не затирає проведену операцію (hold FALSE або NULL).
    expect(String(upsertCalls[0]![0])).toMatch(
      /WHERE NOT \(EXCLUDED\.hold IS TRUE AND mono_transaction\.hold IS NOT TRUE\)/,
    );
  });

  it("pacing: uses sleep between accounts", async () => {
    const sleepMock = vi.fn(async () => {});
    __setBackfillSleep(sleepMock);

    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockReturnValue("test-token");

    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: Buffer.from("ct"),
            token_iv: Buffer.from("iv"),
            token_tag: Buffer.from("tag"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ mono_account_id: "acc1" }, { mono_account_id: "acc2" }],
      })
      .mockResolvedValue({ rows: [] });

    bankProxyFetch.mockResolvedValue({
      status: 200,
      body: JSON.stringify([]),
    });

    const res = makeRes();
    await backfillHandler(makeReq(), res);

    await new Promise((r) => setTimeout(r, 100));

    expect(sleepMock).toHaveBeenCalledWith(60_000);
  });

  it("paginates a full statement page before completing a single account", async () => {
    const sleepMock = vi.fn(async () => {});
    __setBackfillSleep(sleepMock);

    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockReturnValue("test-token");

    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: Buffer.from("ct"),
            token_iv: Buffer.from("iv"),
            token_tag: Buffer.from("tag"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ mono_account_id: "acc1" }],
      })
      .mockResolvedValue({ rows: [] });

    const now = Math.floor(Date.now() / 1000);
    const firstPage = Array.from({ length: 500 }, (_, i) => ({
      id: `tx_${i}`,
      time: now - 100 - i,
      amount: -1000,
      operationAmount: -1000,
      currencyCode: 980,
    }));
    bankProxyFetch
      .mockResolvedValueOnce({
        status: 200,
        body: JSON.stringify(firstPage),
      })
      .mockResolvedValue({
        status: 200,
        body: JSON.stringify([]),
      });

    const res = makeRes();
    await backfillHandler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 100));

    // Перше вікно: повна сторінка + друга сторінка; далі ще два вікна по
    // одному запиту (три місяці, OD-26 Ф-3).
    expect(bankProxyFetch).toHaveBeenCalledTimes(4);
    const paths = bankProxyFetch.mock.calls.map(
      (c) => (c[0] as { path: string }).path,
    );
    const secondTo = Number(paths[1]!.split("/").pop());
    // Друга сторінка того самого вікна йде до найстарішої отриманої операції
    // включно (межа не губить операції тієї самої секунди, `data-65`).
    expect(secondTo).toBe(now - 100 - 499);
    expect(sleepMock).toHaveBeenCalledWith(60_000);
    expect(
      queryMock.mock.calls.some((call) => {
        const sql = call[0];
        return typeof sql === "string" && sql.includes("ON CONFLICT");
      }),
    ).toBe(true);
  });

  it("populates per-user progress while running", async () => {
    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockReturnValue("test-token");

    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: Buffer.from("ct"),
            token_iv: Buffer.from("iv"),
            token_tag: Buffer.from("tag"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ mono_account_id: "acc1" }, { mono_account_id: "acc2" }],
      })
      .mockResolvedValue({ rows: [] });

    bankProxyFetch.mockResolvedValue({
      status: 200,
      body: JSON.stringify([
        {
          id: "tx1",
          time: Math.floor(Date.now() / 1000) - 100,
          amount: -1000,
          operationAmount: -1000,
          currencyCode: 980,
        },
      ]),
    });

    const res = makeRes();
    await backfillHandler(makeReq(), res);

    // After the background loop drains it should land in `completed`.
    // Microtask races between the IIFE and the test make a "running"
    // mid-flight assertion flaky, so we only check the post-completion
    // snapshot here. The synchronous "running" shape is exercised below
    // in the dedicated `backfillProgressHandler` describe block via
    // `__setBackfillProgress`.
    await new Promise((r) => setTimeout(r, 100));
    const finalRes = makeRes();
    await backfillProgressHandler(makeReq(), finalRes);
    const final = finalRes.body as Record<string, unknown>;
    expect(final["status"]).toBe("completed");
    expect(final["accountsTotal"]).toBe(2);
    expect(final["accountsProcessed"]).toBe(2);
    expect(typeof final["transactionsProcessed"]).toBe("number");
    expect((final["transactionsProcessed"] as number) > 0).toBe(true);
    expect(final["completedAt"]).toBeTypeOf("string");
    expect(final["currentAccountId"]).toBeNull();
  });

  it("captures lastError when background work throws", async () => {
    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockReturnValue("test-token");

    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: Buffer.from("ct"),
            token_iv: Buffer.from("iv"),
            token_tag: Buffer.from("tag"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ mono_account_id: "acc_oops" }],
      })
      .mockResolvedValue({ rows: [] });

    bankProxyFetch.mockResolvedValue({
      status: 503,
      body: "Monobank rate limited",
    });

    const res = makeRes();
    await backfillHandler(makeReq(), res);

    await new Promise((r) => setTimeout(r, 100));
    const progressRes = makeRes();
    await backfillProgressHandler(makeReq(), progressRes);
    const snapshot = progressRes.body as Record<string, unknown>;
    expect(snapshot["status"]).toBe("failed");
    expect(typeof snapshot["lastError"]).toBe("string");
    // Клієнту йде узагальнений текст без тіла відповіді банку.
    expect(snapshot["lastError"] as string).not.toMatch(/rate limited/);
    expect(snapshot["lastError"] as string).not.toMatch(/Monobank API error/);
    expect(snapshot["lastError"] as string).toMatch(/Monobank/);
  });

  it("disconnect (abortBackfill) зупиняє бекфіл перед наступним запитом до банку", async () => {
    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockReturnValue("test-token");
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: Buffer.from("ct"),
            token_iv: Buffer.from("iv"),
            token_tag: Buffer.from("tag"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ mono_account_id: "a1" }, { mono_account_id: "a2" }],
      })
      .mockResolvedValue({ rows: [] });
    bankProxyFetch.mockResolvedValue({ status: 200, body: [] });
    // Пауза між рахунками: на ній «відключаємо».
    __setBackfillSleep(async () => {
      abortBackfill("user_1");
    });

    await backfillHandler(makeReq(), makeRes());
    await new Promise((r) => setTimeout(r, 50));

    // Рахунок a1 відпрацював (1 запит), на a2 цикл зупинився до походу в банк.
    expect(bankProxyFetch.mock.calls.length).toBeLessThanOrEqual(3);
    const callsAfter = bankProxyFetch.mock.calls.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(bankProxyFetch.mock.calls.length).toBe(callsAfter);
    // Місце вільне для нового бекфілу.
    const lease = acquireBackfillLease("user_1");
    expect(lease).not.toBeNull();
  });

  it("повертає 429, якщо бекфіл користувача вже тримає спільна оренда (фоновий після connect)", async () => {
    const held = acquireBackfillLease("user_1");
    expect(held).not.toBeNull();
    await expect(backfillHandler(makeReq(), makeRes())).rejects.toMatchObject({
      status: 429,
      code: "RATE_LIMIT",
    });
    expect(bankProxyFetch).not.toHaveBeenCalled();
  });

  describe("три місяці історії (OD-26 Ф-3 (а), П-3 (А))", () => {
    function seedOneAccount() {
      (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
        "a".repeat(64);
      decryptToken.mockReturnValue("test-token");
      queryMock
        .mockResolvedValueOnce({
          rows: [
            {
              token_ciphertext: Buffer.from("ct"),
              token_iv: Buffer.from("iv"),
              token_tag: Buffer.from("tag"),
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [{ mono_account_id: "acc1" }] })
        .mockResolvedValue({ rows: [] });
    }

    const DAY = 86_400;

    it("тягне три суцільні вікна по 31 дню, найновіше першим, з паузою перед кожним запитом, крім першого", async () => {
      const sleepMock = vi.fn(async () => {});
      __setBackfillSleep(sleepMock);
      seedOneAccount();
      bankProxyFetch.mockResolvedValue({ status: 200, body: "[]" });

      await backfillHandler(makeReq(), makeRes());
      await new Promise((r) => setTimeout(r, 100));

      expect(bankProxyFetch).toHaveBeenCalledTimes(3);
      const ranges = bankProxyFetch.mock.calls.map((c) => {
        const parts = (c[0] as { path: string }).path.split("/");
        return { from: Number(parts.at(-2)), to: Number(parts.at(-1)) };
      });
      for (const r of ranges) expect(r.to - r.from).toBe(31 * DAY);
      expect(ranges[1]!.to).toBe(ranges[0]!.from - 1);
      expect(ranges[2]!.to).toBe(ranges[1]!.from - 1);
      // Ліміт Monobank: один запит виписки на 60 с на токен.
      expect(sleepMock).toHaveBeenCalledTimes(2);
      expect(sleepMock).toHaveBeenCalledWith(60_000);

      const progress = makeRes();
      await backfillProgressHandler(makeReq(), progress);
      expect((progress.body as { status: string }).status).toBe("completed");
    });

    it("обрив на другому вікні зупиняє рахунок: старіше вікно не тягнеться, дірки немає, стан «failed»", async () => {
      seedOneAccount();
      bankProxyFetch
        .mockResolvedValueOnce({ status: 200, body: "[]" })
        .mockResolvedValueOnce({ status: 429, body: "Too many requests" })
        .mockResolvedValue({ status: 200, body: "[]" });

      await backfillHandler(makeReq(), makeRes());
      await new Promise((r) => setTimeout(r, 100));

      expect(bankProxyFetch).toHaveBeenCalledTimes(2);
      const progress = makeRes();
      await backfillProgressHandler(makeReq(), progress);
      expect((progress.body as { status: string }).status).toBe("failed");
      // Мітку завершення не ставимо: робота не дійшла до кінця.
      expect(
        queryMock.mock.calls.some(
          (c) => typeof c[0] === "string" && c[0].includes("last_backfill_at"),
        ),
      ).toBe(false);
    });
  });
});

describe("backfillProgressHandler", () => {
  it("returns 401 when there is no session user", async () => {
    const res = makeRes();
    await backfillProgressHandler({ body: {} } as unknown as Request, res);
    expect(res.statusCode).toBe(401);
  });

  it("returns an idle snapshot for users without a job", async () => {
    const res = makeRes();
    await backfillProgressHandler(makeReq("user_idle"), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      status: "idle",
      startedAt: null,
      completedAt: null,
      accountsTotal: 0,
      accountsProcessed: 0,
      currentAccountId: null,
      transactionsProcessed: 0,
      lastError: null,
    });
  });

  it("serialises a synthetic running snapshot", async () => {
    __setBackfillProgress("user_1", {
      status: "running",
      startedAt: new Date("2026-04-01T10:00:00.000Z"),
      accountsTotal: 5,
      accountsProcessed: 2,
      currentAccountId: "acc_3",
      transactionsProcessed: 423,
    });

    const res = makeRes();
    await backfillProgressHandler(makeReq(), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      status: "running",
      accountsTotal: 5,
      accountsProcessed: 2,
      currentAccountId: "acc_3",
      transactionsProcessed: 423,
      startedAt: "2026-04-01T10:00:00.000Z",
      completedAt: null,
      lastError: null,
    });
  });
});

describe("backfill: звірка скасованих холдів", () => {
  function seed() {
    (env as { MONO_TOKEN_ENC_KEY: string | undefined }).MONO_TOKEN_ENC_KEY =
      "a".repeat(64);
    decryptToken.mockReturnValue("test-token");
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: Buffer.from("ct"),
            token_iv: Buffer.from("iv"),
            token_tag: Buffer.from("tag"),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ mono_account_id: "acc1" }] })
      .mockResolvedValue({ rows: [], rowCount: 0 });
  }

  const softDeletes = () =>
    queryMock.mock.calls.filter(
      (c: unknown[]) =>
        typeof c[0] === "string" &&
        (c[0] as string).includes("SET deleted_at = NOW()"),
    );

  it("повні вікна (неповна сторінка): звірка для кожного вікна з id із виписки", async () => {
    seed();
    const now = Math.floor(Date.now() / 1000);
    bankProxyFetch.mockResolvedValue({
      status: 200,
      body: JSON.stringify([
        {
          id: "tx_seen",
          time: now - 100,
          amount: -500,
          operationAmount: -500,
          currencyCode: 980,
        },
      ]),
    });
    await backfillHandler(makeReq(), makeRes());
    await new Promise((r) => setTimeout(r, 100));

    const calls = softDeletes();
    expect(calls).toHaveLength(3);
    const params = calls[0]![1] as unknown[];
    expect(params[0]).toBe("user_1");
    expect(params[1]).toBe("acc1");
    expect(params[5]).toEqual(["tx_seen"]);
  });

  it("порожня виписка: звірки немає (захист від порожньої відповіді upstream)", async () => {
    seed();
    bankProxyFetch.mockResolvedValue({ status: 200, body: "[]" });
    await backfillHandler(makeReq(), makeRes());
    await new Promise((r) => setTimeout(r, 100));
    expect(softDeletes()).toHaveLength(0);
  });

  it("обрізання по MAX_PAGES: вікно неповне, звірки немає", async () => {
    seed();
    const now = Math.floor(Date.now() / 1000);
    // Кожна сторінка повна й просувається назад по часу, тож гортання
    // впирається в ліміт сторінок, а не в кінець виписки.
    let call = 0;
    bankProxyFetch.mockImplementation(async () => {
      const base = now - call * 1000;
      call++;
      return {
        status: 200,
        body: JSON.stringify(
          Array.from({ length: 500 }, (_, i) => ({
            id: `tx_${call}_${i}`,
            time: base - 1 - i,
            amount: -1,
            operationAmount: -1,
            currencyCode: 980,
          })),
        ),
      };
    });
    await backfillHandler(makeReq(), makeRes());
    await new Promise((r) => setTimeout(r, 400));
    // Перше вікно впирається в MAX_PAGES (звірки немає); решта вікон теж
    // повні, тож жодне не вважається завантаженим повністю.
    expect(softDeletes()).toHaveLength(0);
  });

  it("2xx-тіло не масив посеред вікна: вікно неповне, звірки немає", async () => {
    seed();
    const now = Math.floor(Date.now() / 1000);
    let call = 0;
    bankProxyFetch.mockImplementation(async () => {
      call++;
      if (call > 1) return { status: 200, body: JSON.stringify({}) };
      return {
        status: 200,
        body: JSON.stringify(
          Array.from({ length: 500 }, (_, i) => ({
            id: `tx_${i}`,
            time: now - 1 - i,
            amount: -1,
            operationAmount: -1,
            currencyCode: 980,
          })),
        ),
      };
    });
    await backfillHandler(makeReq(), makeRes());
    await new Promise((r) => setTimeout(r, 200));
    expect(softDeletes()).toHaveLength(0);
  });

  it("помилка виписки: звірки немає", async () => {
    seed();
    bankProxyFetch.mockResolvedValue({ status: 429, body: "slow down" });
    await backfillHandler(makeReq(), makeRes());
    await new Promise((r) => setTimeout(r, 100));
    expect(softDeletes()).toHaveLength(0);
  });
});
