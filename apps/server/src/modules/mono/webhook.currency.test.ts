import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Request, Response } from "express";
import type { Mock } from "vitest";

vi.mock("../../db.js", () => {
  const pool = { connect: vi.fn(), query: vi.fn() };
  return { default: pool, pool, query: vi.fn() };
});
vi.mock("../../obs/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  serializeError: vi.fn((e: unknown) => ({ message: String(e) })),
}));
vi.mock("../../push/send.js", () => ({
  sendToUserQuietly: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./monoPushGate.js", () => ({
  loadMonoPushVerdict: vi.fn().mockResolvedValue("send"),
}));
vi.mock("../finyk/push/limitPush.js", () => ({
  runFinykLimitPushQuietly: vi.fn().mockResolvedValue(undefined),
}));

import _pool, { query as _query } from "../../db.js";
import { sendToUserQuietly as _send } from "../../push/send.js";
import { runFinykLimitPushQuietly as _limit } from "../finyk/push/limitPush.js";
import { buildMonoPushPayload, webhookHandler } from "./webhook.js";

const dbQuery = _query as unknown as Mock;
const pool = _pool as unknown as { connect: Mock };
const sendPush = _send as unknown as Mock;
const limitPush = _limit as unknown as Mock;

const base = {
  id: "tx1",
  time: 1714000000,
  description: "Apple",
  mcc: 5734,
  hold: false,
};

describe("buildMonoPushPayload: валюта рахунку", () => {
  it("передає лише ID конкретної операції, зокрема для прихованого валютного рахунку", () => {
    const payload = buildMonoPushPayload(
      {
        ...base,
        id: "bank/tx?x=1&extra=2",
        amount: -1250,
        operationAmount: -1250,
        currencyCode: 840,
      },
      "private-account",
      840,
      true,
    );
    expect(payload.url).toBe(
      "/finyk/transactions?tx=bank%2Ftx%3Fx%3D1%26extra%3D2",
    );
    expect(payload.title).toBe("Операція за карткою");
  });
  it("валютна покупка гривневою карткою: символ ₴, операція в дужках", () => {
    const p = buildMonoPushPayload(
      {
        ...base,
        amount: -41500,
        operationAmount: -1000,
        currencyCode: 840,
        balance: 1200000,
      },
      "acc",
      980,
    );
    expect(p.title).toBe("−415,00 ₴ (−10,00 $)");
    expect(p.body).toBe("Apple · доступно 12 000,00 ₴");
  });

  it("гривнева покупка доларовою карткою: символ $, операція в гривні", () => {
    const p = buildMonoPushPayload(
      {
        ...base,
        amount: -1000,
        operationAmount: -41500,
        currencyCode: 980,
        balance: 50000,
      },
      "acc",
      840,
    );
    expect(p.title).toBe("−10,00 $ (−415,00 ₴)");
    expect(p.body).toBe("Apple · доступно 500,00 $");
  });

  it("однакові суми: без дужок", () => {
    const p = buildMonoPushPayload(
      { ...base, amount: -1000, operationAmount: -1000, currencyCode: 840 },
      "acc",
      840,
    );
    expect(p.title).toBe("−10,00 $");
  });

  it("суми приховано: ні суми операції, ні залишку", () => {
    const p = buildMonoPushPayload(
      {
        ...base,
        amount: -41500,
        operationAmount: -1000,
        currencyCode: 840,
        balance: 1200000,
      },
      "acc",
      980,
      true,
    );
    expect(p.title).toBe("Операція за карткою");
    expect(p.body).toBe("Apple");
  });
});

describe("webhookHandler: «Приховувати суми»", () => {
  it("show_balance = false: push іде без суми й залишку", async () => {
    pool.connect.mockResolvedValue(
      clientWith([{ inserted: true, account_currency_code: 980 }]),
    );
    dbQuery.mockImplementation(async (sql: string) =>
      /show_balance/.test(sql)
        ? { rows: [{ show_balance: false }] }
        : { rows: [{ user_id: "u1" }] },
    );
    await webhookHandler(
      makeReq({
        ...base,
        amount: -41500,
        operationAmount: -41500,
        currencyCode: 980,
        balance: 1200000,
      }),
      makeRes(),
    );
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0]![1]).toMatchObject({
      title: "Операція за карткою",
      body: "Apple",
    });
  });
});

function makeReq(item: Record<string, unknown>): Request {
  return {
    params: { secret: "s".repeat(64) },
    headers: {},
    body: {
      type: "StatementItem",
      data: { account: "acc", statementItem: item },
    },
  } as unknown as Request;
}
function makeRes(): Response {
  const res = {
    statusCode: 200,
    status(c: number) {
      this.statusCode = c;
      return this;
    },
    json() {
      return this;
    },
  };
  return res as unknown as Response;
}

function clientWith(upsertRows: unknown[]) {
  const client = { query: vi.fn(), release: vi.fn() };
  client.query.mockImplementation(async (sql: string) => {
    if (/INSERT INTO mono_transaction/.test(sql)) {
      return { rows: upsertRows, rowCount: upsertRows.length };
    }
    if (/FROM mono_connection/.test(sql)) return { rows: [{}], rowCount: 1 };
    return {};
  });
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  dbQuery.mockResolvedValue({ rows: [{ user_id: "u1" }] });
});

describe("webhookHandler: валюта рахунку", () => {
  it("валютна покупка гривневою карткою запускає оцінку ліміту (рахунок з БД)", async () => {
    const client = clientWith([{ inserted: true, account_currency_code: 980 }]);
    pool.connect.mockResolvedValue(client);
    await webhookHandler(
      makeReq({
        ...base,
        amount: -41500,
        operationAmount: -1000,
        currencyCode: 840,
        balance: 1200000,
      }),
      makeRes(),
    );
    await Promise.resolve();
    expect(limitPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0]![1].title).toBe("−415,00 ₴ (−10,00 $)");
  });

  it("гривнева покупка доларовою карткою теж запускає оцінку ліміту", async () => {
    const client = clientWith([{ inserted: true, account_currency_code: 840 }]);
    pool.connect.mockResolvedValue(client);
    await webhookHandler(
      makeReq({
        ...base,
        amount: -1000,
        operationAmount: -41500,
        currencyCode: 980,
      }),
      makeRes(),
    );
    await Promise.resolve();
    expect(limitPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0]![1].title).toBe("−10,00 $ (−415,00 ₴)");
  });

  it("без валюти рахунку в БД береться евристика за сумами", async () => {
    const client = clientWith([{ inserted: true }]);
    pool.connect.mockResolvedValue(client);
    await webhookHandler(
      makeReq({
        ...base,
        amount: -41500,
        operationAmount: -1000,
        currencyCode: 840,
      }),
      makeRes(),
    );
    await Promise.resolve();
    expect(limitPush).toHaveBeenCalledTimes(1);
  });
});

describe("webhookHandler: застаріла hold-подія", () => {
  it("upsert з умовою проти перезапису settled-рядка; порожній результат: без балансу і push", async () => {
    const client = clientWith([]);
    pool.connect.mockResolvedValue(client);
    const res = makeRes();
    await webhookHandler(
      makeReq({
        ...base,
        hold: true,
        amount: -1000,
        operationAmount: -1000,
        currencyCode: 980,
        balance: 777,
      }),
      res,
    );
    await Promise.resolve();
    const sqls = client.query.mock.calls.map((c) => String(c[0]));
    const upsert = sqls.find((s) => /INSERT INTO mono_transaction/.test(s))!;
    expect(upsert).toMatch(
      /WHERE NOT \(EXCLUDED\.hold IS TRUE AND mono_transaction\.hold IS NOT TRUE\)/,
    );
    expect(sqls.some((s) => /UPDATE mono_account/.test(s))).toBe(false);
    expect((res as unknown as { statusCode: number }).statusCode).toBe(200);
    expect(sendPush).not.toHaveBeenCalled();
  });
});
