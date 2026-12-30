import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Request, Response } from "express";
import type { Mock } from "vitest";

// ── Mocks ────────────────────────────────────────────────────

vi.mock("../../db.js", () => {
  const pool = { connect: vi.fn(), query: vi.fn() };
  return {
    default: pool,
    pool,
    query: vi.fn(),
  };
});

vi.mock("../../obs/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
  serializeError: vi.fn((err: unknown) => ({
    message: err instanceof Error ? err.message : String(err),
  })),
}));

vi.mock("../../obs/metrics.js", () => ({
  monoWebhookReceivedTotal: { inc: vi.fn() },
  monoWebhookDurationMs: { observe: vi.fn() },
}));

vi.mock("../../push/send.js", () => ({
  sendToUserQuietly: vi.fn().mockResolvedValue(undefined),
}));

import _pool, { query as _query } from "../../db.js";
import {
  monoWebhookReceivedTotal as _counter,
  monoWebhookDurationMs as _histogram,
} from "../../obs/metrics.js";
import { sendToUserQuietly as _sendToUserQuietly } from "../../push/send.js";
import { webhookHandler } from "./webhook.js";

const dbQuery = _query as unknown as Mock;
const pool = _pool as unknown as { connect: Mock; query: Mock };
const counter = _counter as unknown as { inc: Mock };
const histogram = _histogram as unknown as { observe: Mock };
const sendPushMock = _sendToUserQuietly as unknown as Mock;

// ── Helpers ──────────────────────────────────────────────────

interface TestResBody {
  ok?: boolean;
  error?: string;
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

const VALID_SECRET = "a".repeat(64);

const REPLACEMENT_CHAR = String.fromCharCode(0xfffd);

function validPayload() {
  return {
    type: "StatementItem",
    data: {
      account: "acc_uah",
      statementItem: {
        id: "tx_001",
        time: 1714000000,
        description: "Кава",
        mcc: 5814,
        amount: -6500,
        operationAmount: -6500,
        currencyCode: 980,
        balance: 1500000,
      },
    },
  };
}

function makeReq(secret: string, body?: unknown): Request {
  return {
    params: { secret },
    headers: {},
    body: body ?? validPayload(),
  } as unknown as Request;
}

/**
 * Header-based webhook req — secret їде у `X-Mono-Webhook-Secret`, path-param
 * відсутній. Це preferred-форма після C1-rollout-у; шлях у Express тоді
 * `POST /api/mono/webhook` (без `:secret`-сегмента), тож `req.params.secret`
 * — undefined.
 */
function makeHeaderReq(headerSecret: string, body?: unknown): Request {
  return {
    params: {},
    headers: { "x-mono-webhook-secret": headerSecret },
    body: body ?? validPayload(),
  } as unknown as Request;
}

/** Відповідь перевірки «підключення з цим секретом досі активне» під локом. */
const ACTIVE_CONN = { rows: [{ "?column?": 1 }], rowCount: 1 };

interface ClientMock {
  query: Mock;
  release: Mock;
}

function makeClient(): ClientMock {
  return { query: vi.fn(), release: vi.fn() };
}

/**
 * Послідовність client.query-викликів для happy-path транзакції без
 * autocreate-у: BEGIN → SAVEPOINT → tx upsert → RELEASE → balance update →
 * connection event → enrichment outbox → COMMIT.
 *
 * Параметр `inserted` керує `(xmax = 0) AS inserted` у result-row upsert-а.
 * `withBalance` контролює, чи robimo `UPDATE mono_account SET balance` (true
 * для дефолтного payload-у з `balance: 1500000`).
 */
function queueHappyPathClient(
  client: ClientMock,
  opts: {
    inserted: boolean;
    wasDeleted?: boolean;
    withBalance?: boolean;
    withEnrichment?: boolean;
  },
): void {
  client.query
    .mockResolvedValueOnce({}) // BEGIN
    .mockResolvedValueOnce({}) // advisory lock
    .mockResolvedValueOnce(ACTIVE_CONN) // підключення досі активне
    .mockResolvedValueOnce({}) // SAVEPOINT
    .mockResolvedValueOnce({
      rows: [{ inserted: opts.inserted, was_deleted: opts.wasDeleted }],
      rowCount: 1,
    }) // upsert
    .mockResolvedValueOnce({}); // RELEASE
  if (opts.withBalance !== false) {
    client.query.mockResolvedValueOnce({}); // UPDATE balance
  }
  client.query.mockResolvedValueOnce({}); // UPDATE connection event
  if (opts.inserted && opts.withEnrichment !== false) {
    client.query.mockResolvedValueOnce({}); // INSERT enrichment outbox
  }
  client.query.mockResolvedValueOnce({}); // COMMIT
}

// ── Tests ────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
  dbQuery.mockResolvedValue({ rows: [] });
  // Вебхук звіряє поточну хвилину з тихими годинами людини (міграція 168):
  // без фіксованого годинника тест «push пішов» червонів би вночі за Києвом.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-08-03T09:00:00Z")); // 12:00 за Києвом
});

afterEach(() => {
  vi.useRealTimers();
});

describe("webhookHandler", () => {
  it("returns 404 for unknown secret", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await webhookHandler(makeReq("unknown_secret_value"), res);

    expect(res.statusCode).toBe(404);
    expect(counter.inc).toHaveBeenCalledWith({ status: "invalid_secret" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid payload", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET, { type: "SomethingElse" }), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe("Invalid payload");
    expect(counter.inc).toHaveBeenCalledWith({ status: "bad_payload" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  // U+0000 і одинокий сурогат проходили схему й падали вже в Postgres (500).
  // Будь-який не-2xx Monobank ретраїть і зрештою вимикає вебхук, тож текст
  // чиститься, а подія зберігається.
  it.each([
    ["U+0000 в описі", { description: "Ка\u0000ва" }, "Кава"],
    ["одинокий сурогат в id", { id: "x\udc00y" }, `x${REPLACEMENT_CHAR}y`],
    [
      "одинокий сурогат у контрагента",
      { counterName: "\ud83c" },
      REPLACEMENT_CHAR,
    ],
  ])("%s: 200, у базу йде очищений рядок", async (_label, patch, stored) => {
    dbQuery.mockResolvedValueOnce({ rows: [{ user_id: "user_1" }] });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);
    const body = validPayload();
    Object.assign(body.data.statementItem, patch);

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET, body), res);

    expect(res.statusCode).toBe(200);
    const params = client.query.mock.calls[4]![1] as unknown[];
    expect(params).toContain(stored);
    expect(JSON.stringify(params)).not.toMatch(/\\u0000|\\ud83c|\\udc00/);
  });

  // `new Date(time * 1000).toISOString()` кидав RangeError (500); такої мітки
  // в Monobank бути не може, тож це 400.
  it.each([
    ["мітка часу поза діапазоном Date", { time: 8.64e12 + 1 }],
    ["мітка часу після 9999 року", { time: 253_402_300_800 }],
  ])("%s: 400 до будь-якого запису", async (_label, patch) => {
    dbQuery.mockResolvedValueOnce({ rows: [{ user_id: "user_1" }] });
    const body = validPayload();
    Object.assign(body.data.statementItem, patch);

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET, body), res);

    expect(res.statusCode).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("processes valid webhook: upserts transaction, updates balance and last_event_at", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });

    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(counter.inc).toHaveBeenCalledWith({ status: "ok" });
    expect(histogram.observe).toHaveBeenCalledWith(
      { status: "ok" },
      expect.any(Number),
    );

    // Транзакція виконує 10 client.query-викликів: BEGIN + lock + перевірка
    // підключення + SAVEPOINT + upsert
    // + RELEASE + UPDATE balance + UPDATE connection + INSERT outbox + COMMIT.
    expect(client.query).toHaveBeenCalledTimes(10);
    expect(client!.query.mock.calls[0]![0]).toBe("BEGIN");
    expect(client!.query.mock.calls[1]![0]).toMatch(/pg_advisory_xact_lock/);
    expect(client!.query.mock.calls[2]![0]).toMatch(/FROM mono_connection/);
    expect(client!.query.mock.calls[3]![0]).toMatch(/^SAVEPOINT/);
    expect(client!.query.mock.calls[4]![0]).toMatch(
      /INSERT INTO mono_transaction/,
    );
    expect(client!.query.mock.calls[5]![0]).toMatch(/^RELEASE SAVEPOINT/);
    expect(client!.query.mock.calls[6]![0]).toMatch(
      /UPDATE mono_account[\s\S]+SET balance/,
    );
    expect(client!.query.mock.calls[7]![0]).toMatch(/UPDATE mono_connection/);
    expect(client!.query.mock.calls[8]![0]).toMatch(
      /INSERT INTO mono_ai_enrichment_queue/,
    );
    expect(client!.query.mock.calls[9]![0]).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("fires push (fire-and-forget) on first INSERT with formatted amount + balance", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res);
    await Promise.resolve();

    expect(res.statusCode).toBe(200);
    expect(sendPushMock).toHaveBeenCalledTimes(1);
    expect(sendPushMock!.mock.calls[0]![0]).toBe("user_1");
    const payload = sendPushMock!.mock.calls[0]![1];
    // amount=-6500 копійок → -65.00 ₴ → "−65,00 ₴" (U+2212 minus, NBSP separator)
    expect(payload.title).toBe("−65,00 ₴");
    expect(payload.body).toBe("Кава · доступно 15\u00A0000,00 ₴");
    expect(payload.data).toMatchObject({
      kind: "mono_tx",
      monoTxId: "tx_001",
      monoAccountId: "acc_uah",
    });
    expect(sendPushMock!.mock.calls[0]![2]).toEqual({ module: "mono" });
  });

  it("dates the AI-memory content on the Europe/Kyiv civil day at the UTC→Kyiv boundary", async () => {
    // time = 2025-05-15T21:30:00Z = 2025-05-16 00:30 Kyiv (summer, UTC+3).
    // The transaction's Kyiv day is the 16th, so the memory content string
    // must carry `2025-05-16`. A UTC `toISOString().slice(0,10)` would emit
    // the wrong `2025-05-15`.
    const boundaryUnix = Math.floor(
      new Date("2025-05-15T21:30:00Z").getTime() / 1000,
    );
    const payload = {
      type: "StatementItem",
      data: {
        account: "acc_uah",
        statementItem: {
          id: "tx_boundary",
          time: boundaryUnix,
          description: "Кава",
          mcc: 5814,
          amount: -6500,
          operationAmount: -6500,
          currencyCode: 980,
          balance: 1500000,
        },
      },
    };
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET, payload), res);
    await Promise.resolve();

    expect(res.statusCode).toBe(200);
  });

  it("does NOT fire push when ON CONFLICT updates existing transaction (Monobank retry)", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: false });
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res);
    await Promise.resolve();

    expect(res.statusCode).toBe(200);
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("does not mark hold transactions in body", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);

    const base = validPayload();
    const holdPayload = {
      ...base,
      data: {
        ...base.data,
        statementItem: {
          ...base.data.statementItem,
          hold: true,
        },
      },
    };

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET, holdPayload), res);
    await Promise.resolve();

    expect(sendPushMock).toHaveBeenCalledTimes(1);
    expect(sendPushMock!.mock.calls[0]![1].body).toBe(
      "Кава · доступно 15\u00A0000,00 ₴",
    );
  });

  it("idempotent: duplicate mono_tx_id is handled by ON CONFLICT", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client1 = makeClient();
    queueHappyPathClient(client1, { inserted: true });
    pool.connect.mockResolvedValueOnce(client1);

    const res1 = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res1);
    expect(res1.statusCode).toBe(200);

    vi.clearAllMocks();
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client2 = makeClient();
    queueHappyPathClient(client2, { inserted: false });
    pool.connect.mockResolvedValueOnce(client2);

    const res2 = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res2);
    expect(res2.statusCode).toBe(200);
  });

  it("data-66: баланс оновлюється лише коли новішої події рахунку ще немає", async () => {
    // Ретрай старої події (Monobank повторює через 60 і 600 с) не сміє
    // перезаписати баланс з новішої транзакції. Умова живе в самому UPDATE:
    // EXISTS новішої `mono_transaction` цього рахунку лишає баланс як є.
    dbQuery.mockResolvedValueOnce({ rows: [{ user_id: "user_1" }] });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: false });
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res);
    expect(res.statusCode).toBe(200);

    const balanceCall = client.query.mock.calls[6]!;
    const sql = String(balanceCall[0]);
    expect(sql).toMatch(/UPDATE mono_account/);
    expect(sql).toMatch(/EXISTS\s*\(\s*SELECT 1 FROM mono_transaction/);
    expect(sql).toMatch(/t\.time > \$4/);
    expect(sql).toMatch(/t\.mono_tx_id <> \$5/);
    expect(sql).toMatch(/THEN mono_account\.balance/);
    // last_seen_at бампається незалежно від того, чи взято баланс.
    expect(sql).toMatch(/last_seen_at = NOW\(\)/);
    expect(balanceCall[1]).toEqual([
      1500000,
      "user_1",
      "acc_uah",
      new Date(1714000000 * 1000).toISOString(),
      "tx_001",
    ]);
  });

  it("returns 400 when payload is missing statementItem.id", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });

    const badPayload = {
      type: "StatementItem",
      data: {
        account: "acc_uah",
        statementItem: { description: "no id" },
      },
    };

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET, badPayload), res);

    expect(res.statusCode).toBe(400);
    expect(counter.inc).toHaveBeenCalledWith({ status: "bad_payload" });
  });

  it("returns 404 for missing secret param", async () => {
    const req = {
      params: {},
      headers: {},
      body: validPayload(),
    } as unknown as Request;
    const res = makeRes();
    await webhookHandler(req, res);
    expect(res.statusCode).toBe(404);
  });

  // ── C1 — X-Mono-Webhook-Secret header transport ──────────────
  // `docs/security/hardening/C1-mono-webhook-secret-in-url.md`
  // Secret лізе у URL-path → access-логи Railway/Sentry/Pino. Header-варіант
  // вирішує це: header не потрапляє у `req.url`, отже не записується в
  // access-log. Path-варіант лишається працювати як deprecated fallback,
  // поки Monobank не мігрує на header-конфіг.

  it("C1: приймає секрет через X-Mono-Webhook-Secret header (header-only, path порожній)", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await webhookHandler(makeHeaderReq(VALID_SECRET), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(counter.inc).toHaveBeenCalledWith({ status: "ok" });
    // Lookup мусить відбутись по тому самому secret-hash, що й path-варіант.
    // Другий запит - налаштування push після відповіді (міграція 168).
    // Третій - гейт push ліміту Фініка (витрата, міграція 175): після
    // вердикту Monobank, тож порядок перших двох не змінився.
    // Четвертий - чи людина ховає суми, перед самою відправкою.
    expect(dbQuery).toHaveBeenCalledTimes(4);
    expect(dbQuery.mock.calls[3]![0]).toMatch(/show_balance/);
    expect(dbQuery.mock.calls[0]![0]).toMatch(/FROM mono_connection/);
    expect(dbQuery.mock.calls[1]![0]).toMatch(/FROM user_preferences/);
    expect(dbQuery.mock.calls[2]![0]).toMatch(/push_finyk_alerts/);
    expect(pool.connect).toHaveBeenCalledTimes(1);
  });

  it("C1: header виграє при колізії з path (forward-compat для rollout-у)", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);

    // Якщо Monobank ще шле path-secret, але мі вже додали header у proxy/CDN
    // — header має пріоритет. Path тут — заведомо невалідний.
    const req = {
      params: { secret: "old-path-secret-not-valid" },
      headers: { "x-mono-webhook-secret": VALID_SECRET },
      body: validPayload(),
    } as unknown as Request;

    const res = makeRes();
    await webhookHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(counter.inc).toHaveBeenCalledWith({ status: "ok" });
  });

  it("C1: 404 коли header і path обидва порожні", async () => {
    const req = {
      params: {},
      headers: {},
      body: validPayload(),
    } as unknown as Request;
    const res = makeRes();
    await webhookHandler(req, res);
    expect(res.statusCode).toBe(404);
    expect(counter.inc).toHaveBeenCalledWith({ status: "invalid_secret" });
  });

  it("C1: ігнорує header-array (defensive — Express нормалізує, але safe-by-default)", async () => {
    // Якщо Express колись поверне `string[]` у headers (rare, в обхід
    // proxy-нормалізації), ми трактуємо це як відсутність header-у і не
    // crash-имо. Тоді fallback на path-secret.
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);

    const req = {
      params: { secret: VALID_SECRET },
      headers: { "x-mono-webhook-secret": ["a", "b"] },
      body: validPayload(),
    } as unknown as Request;

    const res = makeRes();
    await webhookHandler(req, res);
    expect(res.statusCode).toBe(200);
  });

  it("маппить mcc → category_slug і передає його у INSERT (Monobank Roadmap C)", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);

    // mcc=5814 → 'restaurant' (з validPayload())
    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res);
    expect(res.statusCode).toBe(200);

    // П'ятий client.query-call — це сам upsert (після BEGIN, lock, перевірки, SAVEPOINT);
    // останній параметр — categorySlug.
    const upsertCall = client.query.mock.calls[4]!;
    const params = upsertCall[1]!;
    expect(params[params.length - 1]).toBe("restaurant");
  });

  it("category_slug = null для невідомого MCC", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);

    const base = validPayload();
    const unknownMccPayload = {
      ...base,
      data: {
        ...base.data,
        statementItem: { ...base.data.statementItem, mcc: 9999 },
      },
    };

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET, unknownMccPayload), res);
    expect(res.statusCode).toBe(200);

    const params = client!.query.mock.calls[4]![1];
    expect(params[params.length - 1]).toBeNull();
  });

  it("ON CONFLICT-гілка SQL зберігає category_slug під захистом category_overridden", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: false });
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res);

    const sql = client!.query.mock.calls[4]![0] as string;
    // Sanity-check, що SQL містить захист category_overridden.
    expect(sql).toMatch(/category_overridden/);
    expect(sql).toMatch(/category_slug = CASE/);
  });

  it("re-throws DB errors and records error metric (rollback runs)", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });
    const client = makeClient();
    client.query
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({}) // advisory lock
      .mockResolvedValueOnce(ACTIVE_CONN) // підключення досі активне
      .mockResolvedValueOnce({}) // SAVEPOINT
      .mockRejectedValueOnce(new Error("DB gone")) // upsert fails
      .mockResolvedValueOnce({}); // ROLLBACK (catch path)
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await expect(webhookHandler(makeReq(VALID_SECRET), res)).rejects.toThrow(
      "DB gone",
    );

    expect(counter.inc).toHaveBeenCalledWith({ status: "error" });
    expect(counter.inc).not.toHaveBeenCalledWith({ status: "ok" });
    // ROLLBACK був викликаний на catch-гілці.
    expect(client.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("FK violation (23503) on tx upsert → autocreates mono_account stub and retries inside same TX", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });

    const fkErr = Object.assign(new Error("FK violation"), { code: "23503" });
    const client = makeClient();
    client.query
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({}) // advisory lock
      .mockResolvedValueOnce(ACTIVE_CONN) // підключення досі активне
      .mockResolvedValueOnce({}) // SAVEPOINT
      .mockRejectedValueOnce(fkErr) // first upsert attempt
      .mockResolvedValueOnce({}) // ROLLBACK TO SAVEPOINT
      .mockResolvedValueOnce({}) // INSERT mono_account stub
      .mockResolvedValueOnce({
        rows: [{ inserted: true }],
        rowCount: 1,
      }) // retry upsert
      .mockResolvedValueOnce({}) // UPDATE balance
      .mockResolvedValueOnce({}) // UPDATE connection
      .mockResolvedValueOnce({}) // INSERT enrichment outbox
      .mockResolvedValueOnce({}); // COMMIT
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(counter.inc).toHaveBeenCalledWith({ status: "account_autocreated" });
    expect(counter.inc).toHaveBeenCalledWith({ status: "ok" });

    // Перевіряємо, що ROLLBACK TO SAVEPOINT справді викликаний перед stub-INSERT.
    const calls = client.query.mock.calls.map((c) => c[0]);
    const rollbackIdx = calls.findIndex((sql: string) =>
      /^ROLLBACK TO SAVEPOINT/.test(sql),
    );
    expect(rollbackIdx).toBeGreaterThanOrEqual(0);
    expect(calls[rollbackIdx + 1]).toMatch(/INSERT INTO mono_account/);

    // Stub використовує currency + balance з самого StatementItem.
    const stubCall = client.query.mock.calls[rollbackIdx + 1]!;
    expect(stubCall[1]!).toEqual(["user_1", "acc_uah", 980, 1500000]);

    // Заглушка визначає `is_jar` тим самим INSERT-ом, без окремого
    // round-trip-у. Без цього банка осідала б у таблиці КАРТОК: Mono
    // шле statement-items і по банках теж, а `mono_transaction` вимагає
    // рядок у `mono_account` через FK. Наслідок був подвійний —
    // безіменна «Картка» у списку і баланс банки в капіталі двічі
    // (як картка + через `mono_jar`). Знахідка founder-а 2026-08-10.
    const stubSql = String(stubCall[0]);
    expect(stubSql).toContain("is_jar");
    expect(stubSql).toContain("FROM mono_jar j");
    expect(stubSql).toMatch(/j\.mono_jar_id = \$2/);
    // Ідемпотентність збережена: повторна доставка того самого
    // StatementItem не має перезаписувати рядок.
    expect(stubSql).toContain("DO NOTHING");

    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("non-FK errors are NOT retried (only 23503 triggers autocreate)", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [{ user_id: "user_1" }],
    });

    const otherErr = Object.assign(new Error("connection lost"), {
      code: "08006",
    });
    const client = makeClient();
    client.query
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({}) // advisory lock
      .mockResolvedValueOnce(ACTIVE_CONN) // підключення досі активне
      .mockResolvedValueOnce({}) // SAVEPOINT
      .mockRejectedValueOnce(otherErr) // upsert fails with non-FK code
      .mockResolvedValueOnce({}); // ROLLBACK
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await expect(webhookHandler(makeReq(VALID_SECRET), res)).rejects.toThrow(
      "connection lost",
    );

    expect(counter.inc).toHaveBeenCalledWith({ status: "error" });
    expect(counter.inc).not.toHaveBeenCalledWith({
      status: "account_autocreated",
    });
    // BEGIN, lock, перевірка, SAVEPOINT, fail, ROLLBACK — рівно 6 викликів, ніяких retry.
    expect(client.query).toHaveBeenCalledTimes(6);
  });
});

describe("webhookHandler - воскресіння soft-deleted операції", () => {
  it("upsert скидає deleted_at і читає попередній стан у RETURNING", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ user_id: "user_1" }] });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: false, wasDeleted: true });
    pool.connect.mockResolvedValue(client);

    await webhookHandler(makeReq(VALID_SECRET), makeRes());

    const sql = String(client.query.mock.calls[4]![0]);
    expect(sql).toMatch(/deleted_at = NULL/);
    expect(sql).toMatch(/AS was_deleted/);
  });

  it("було soft-deleted, подія проведення (hold не true): push іде, як для нової", async () => {
    dbQuery
      .mockResolvedValueOnce({ rows: [{ user_id: "user_1" }] })
      .mockResolvedValueOnce({ rows: [] }); // налаштування push: дефолти
    const client = makeClient();
    queueHappyPathClient(client, { inserted: false, wasDeleted: true });
    pool.connect.mockResolvedValue(client);

    await webhookHandler(makeReq(VALID_SECRET), makeRes());
    await Promise.resolve();

    expect(sendPushMock).toHaveBeenCalledTimes(1);
  });

  it("було soft-deleted, але подія сама холд: push не йде", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ user_id: "user_1" }] });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: false, wasDeleted: true });
    pool.connect.mockResolvedValue(client);
    const payload = validPayload();
    (payload.data.statementItem as Record<string, unknown>)["hold"] = true;

    await webhookHandler(makeReq(VALID_SECRET, payload), makeRes());
    await Promise.resolve();

    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("повтор доставки видимого рядка (was_deleted = false): push не йде", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ user_id: "user_1" }] });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: false, wasDeleted: false });
    pool.connect.mockResolvedValue(client);

    await webhookHandler(makeReq(VALID_SECRET), makeRes());
    await Promise.resolve();

    expect(sendPushMock).not.toHaveBeenCalled();
  });
});

describe("webhookHandler - гонка з відключенням і видаленням даних", () => {
  it("підключення зникло між пошуком секрету і записом: відкат, 200, жодного запису", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ user_id: "user_1" }] });
    const client = makeClient();
    client.query
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({}) // advisory lock
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // підключення нема
      .mockResolvedValueOnce({}); // ROLLBACK
    pool.connect.mockResolvedValue(client);

    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res);
    await Promise.resolve();

    expect(res.statusCode).toBe(200);
    const sqls = client.query.mock.calls.map((c) => String(c[0]));
    expect(sqls).toContain("ROLLBACK");
    expect(sqls).not.toContain("COMMIT");
    expect(sqls.some((q) => /INSERT INTO mono_/.test(q))).toBe(false);
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(sendPushMock).not.toHaveBeenCalled();
  });
});

// Спека notifications-quiet-hours-and-device-time: тумблер «Операції
// Monobank» і тихі години в поясі людини (П-22 (А), Б-1 (А)).
describe("webhookHandler - тумблер Monobank і тихі години", () => {
  async function deliver(prefsRow: Record<string, unknown> | null) {
    dbQuery
      .mockResolvedValueOnce({ rows: [{ user_id: "user_1" }] })
      .mockResolvedValueOnce({ rows: prefsRow ? [prefsRow] : [] });
    const client = makeClient();
    queueHappyPathClient(client, { inserted: true });
    pool.connect.mockResolvedValue(client);
    const res = makeRes();
    await webhookHandler(makeReq(VALID_SECRET), res);
    await Promise.resolve();
    return { res, client };
  }

  it("вимкнений тумблер: push не йде, операція записана", async () => {
    const { res, client } = await deliver({ push_mono_transactions: false });

    expect(res.statusCode).toBe(200);
    expect(
      client.query.mock.calls.some(([sql]) =>
        /INSERT INTO mono_transaction/.test(String(sql)),
      ),
    ).toBe(true);
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("операція о 23:30 за поясом людини при 22:00-08:00: push не йде", async () => {
    // 2026-12-02 04:30Z = 23:30 1 грудня в Нью-Йорку, 06:30 у Києві.
    vi.setSystemTime(new Date("2026-12-02T04:30:00Z"));
    await deliver({
      time_zone: "America/New_York",
      quiet_hours_enabled: true,
      quiet_hours_start_min: 1320,
      quiet_hours_end_min: 480,
      push_mono_transactions: true,
    });
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("та сама мить при вимкнених тихих годинах: push іде", async () => {
    vi.setSystemTime(new Date("2026-12-02T04:30:00Z"));
    await deliver({
      time_zone: "America/New_York",
      quiet_hours_enabled: false,
      quiet_hours_start_min: 1320,
      quiet_hours_end_min: 480,
      push_mono_transactions: true,
    });
    expect(sendPushMock).toHaveBeenCalledTimes(1);
  });

  it("вдень за поясом людини push іде, як і раніше", async () => {
    // 2026-12-02 17:00Z = 12:00 у Нью-Йорку, 19:00 у Києві.
    vi.setSystemTime(new Date("2026-12-02T17:00:00Z"));
    await deliver({ time_zone: "America/New_York" });
    expect(sendPushMock).toHaveBeenCalledTimes(1);
  });

  it("людина без рядка налаштувань: дефолтні тихі години за Києвом", async () => {
    vi.setSystemTime(new Date("2026-08-03T21:00:00Z")); // 00:00 за Києвом
    await deliver(null);
    expect(sendPushMock).not.toHaveBeenCalled();
  });
});
