import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Request, Response } from "express";
import type { Mock } from "vitest";

vi.mock("../../db.js", () => ({
  query: vi.fn(),
}));

// `jarsHandler` best-effort refreshes from Monobank before the SELECT
// (see `refreshJarsFromMono` in `jars.ts`) — mocked out here so this stays
// a pure unit test of the SELECT + serialize path, same as `accountsHandler`.
vi.mock("./jars.js", () => ({
  refreshJarsFromMono: vi.fn().mockResolvedValue(undefined),
}));

const fillMissingAmountUah = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./amountUah.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./amountUah.js")>()),
  fillMissingAmountUah,
}));

const getLatestNbuRates = vi.hoisted(() => vi.fn());
vi.mock("../fx/nbuRate.js", () => ({ getLatestNbuRates }));

import { query as _query } from "../../db.js";
import { accountsHandler, jarsHandler, transactionsHandler } from "./read.js";

const queryMock = _query as unknown as Mock;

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

function makeReq(
  query: Record<string, string> = {},
  userId = "user_1",
): Request {
  return {
    method: "GET",
    query,
    user: { id: userId },
  } as unknown as Request;
}

beforeEach(() => {
  vi.clearAllMocks();
  getLatestNbuRates.mockResolvedValue(new Map());
});

describe("accountsHandler", () => {
  it("returns accounts for authenticated user", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoAccountId: "acc1",
          sendId: null,
          type: "black",
          currencyCode: 980,
          cashbackType: "UAH",
          maskedPan: ["5375****1234"],
          iban: "UA123",
          balance: 10000,
          creditLimit: 0,
          lastSeenAt: new Date("2025-01-01T00:00:00Z"),
        },
      ],
    });

    const res = makeRes();
    await accountsHandler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    const body = res.body as Array<Record<string, unknown>>;
    expect(body).toHaveLength(1);
    expect(body[0]!["monoAccountId"]).toBe("acc1");
    expect(body[0]!["lastSeenAt"]).toBe("2025-01-01T00:00:00.000Z");
    expect(body[0]!["maskedPan"]).toEqual(["5375****1234"]);
  });

  it("returns empty array when no accounts", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await accountsHandler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("returns 401 if no user", async () => {
    const res = makeRes();
    await accountsHandler({ query: {} } as unknown as Request, res);

    expect(res.statusCode).toBe(401);
  });

  // Регресія: банка теж має рахунковий id і теж шле statement-items, тож
  // вебхук був змушений заводити під неї рядок у `mono_account` (FK
  // `mono_transaction`). Без фільтра вона верталась сюди як картка —
  // безіменна «Картка / Monobank» у списку, а її баланс входив у капітал
  // двічі: як картка і вдруге через `sumJarsUAH`. Знахідка founder-а
  // 2026-08-10; DB-рівнева перевірка — у `read.integration.test.ts`.
  it("виключає заглушки під банки зі списку рахунків", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await accountsHandler(makeReq(), res);

    const sql = String(queryMock.mock.calls[0]![0]);
    expect(sql).toContain("FROM mono_account");
    expect(sql).toContain("is_jar = FALSE");
  });

  it("coerces bigint string columns (balance, creditLimit) to numbers", async () => {
    // node-postgres returns bigint columns as strings by default. The
    // client computes `!a.creditLimit` — non-empty string "0" is truthy
    // and would silently exclude all non-credit cards from "На картках".
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoAccountId: "white",
          type: "white",
          currencyCode: 980,
          cashbackType: null,
          maskedPan: ["444111******0131"],
          iban: null,
          balance: "46789",
          creditLimit: "0",
          lastSeenAt: new Date("2025-01-01T00:00:00Z"),
          sendId: null,
        },
        {
          userId: "user_1",
          monoAccountId: "black",
          type: "black",
          currencyCode: 980,
          cashbackType: null,
          maskedPan: ["444111******3551"],
          iban: null,
          balance: "-42739",
          creditLimit: "4000000",
          lastSeenAt: new Date("2025-01-01T00:00:00Z"),
          sendId: null,
        },
      ],
    });

    const res = makeRes();
    await accountsHandler(makeReq(), res);

    const body = res.body as Array<Record<string, unknown>>;
    expect(body[0]!["balance"]).toBe(46789);
    expect(body[0]!["creditLimit"]).toBe(0);
    expect(typeof body[0]!["balance"]).toBe("number");
    expect(typeof body[0]!["creditLimit"]).toBe("number");
    expect(body[1]!["balance"]).toBe(-42739);
    expect(body[1]!["creditLimit"]).toBe(4000000);
  });

  it("preserves null balance/creditLimit", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoAccountId: "acc1",
          type: null,
          currencyCode: 980,
          cashbackType: null,
          maskedPan: null,
          iban: null,
          balance: null,
          creditLimit: null,
          lastSeenAt: new Date("2025-01-01T00:00:00Z"),
          sendId: null,
        },
      ],
    });

    const res = makeRes();
    await accountsHandler(makeReq(), res);

    const body = res.body as Array<Record<string, unknown>>;
    expect(body[0]!["balance"]).toBeNull();
    expect(body[0]!["creditLimit"]).toBeNull();
  });

  it("accountsHandler response shape matches snapshot", async () => {
    // Fixture simulates node-postgres returning BIGINT columns as strings.
    // balance (BIGINT), credit_limit (BIGINT) arrive as strings from pg.
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoAccountId: "acct_black",
          sendId: "send_abc",
          type: "black",
          currencyCode: 980,
          cashbackType: "UAH",
          maskedPan: ["5375****1234"],
          iban: "UA213223130000026007233566001",
          balance: "1234500",
          creditLimit: "0",
          lastSeenAt: new Date("2025-06-15T10:30:00Z"),
        },
        {
          userId: "user_1",
          monoAccountId: "acct_white",
          sendId: null,
          type: "white",
          currencyCode: 840,
          cashbackType: null,
          maskedPan: ["4111****5678"],
          iban: null,
          balance: "-50000",
          creditLimit: "10000000",
          lastSeenAt: new Date("2025-06-15T09:00:00Z"),
        },
        {
          userId: "user_1",
          monoAccountId: "acct_fop",
          sendId: null,
          type: "fop",
          currencyCode: 980,
          cashbackType: null,
          maskedPan: null,
          iban: "UA543210000000260099887766",
          balance: null,
          creditLimit: null,
          lastSeenAt: new Date("2025-06-14T18:00:00Z"),
        },
      ],
    });

    const res = makeRes();
    await accountsHandler(makeReq(), res);

    expect(res.body).toMatchSnapshot();
  });
});

// Рішення власника 2026-12-16: валютні рахунки й банки входять у капітал
// за курсом НБУ. Курс їде у відповіді, щоб клієнт не залежав від того, чи
// була цього місяця операція у валюті.
describe("курс НБУ для валютних рахунків і банок", () => {
  const usdRate = new Map([
    [840, { uahPerUnit: 41.5, sourceDate: "2026-12-21" }],
  ]);
  const account = (monoAccountId: string, currencyCode: number) => ({
    userId: "user_1",
    monoAccountId,
    sendId: null,
    type: "black",
    currencyCode,
    cashbackType: null,
    maskedPan: [],
    iban: null,
    balance: "500000",
    creditLimit: "0",
    lastSeenAt: new Date("2026-12-22T00:00:00Z"),
  });

  it("дописує курс валютному рахунку і не чіпає гривневий", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [account("uah", 980), account("usd", 840), account("jpy", 392)],
    });
    getLatestNbuRates.mockResolvedValueOnce(usdRate);

    const res = makeRes();
    await accountsHandler(makeReq(), res);

    // Єна має нуль знаків після коми: `мінорні × курс` дав би не ту суму.
    expect(getLatestNbuRates).toHaveBeenCalledWith([840]);
    const body = res.body as Array<Record<string, unknown>>;
    expect(body[0]).not.toHaveProperty("fxRate");
    expect(body[1]!["fxRate"]).toEqual({
      uahPerUnit: 41.5,
      date: "2026-12-21",
    });
    expect(body[2]).not.toHaveProperty("fxRate");
  });

  it("дописує курс валютній банці", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoJarId: "jar_usd",
          sendId: null,
          title: "Подушка",
          description: null,
          currencyCode: 840,
          balance: "100000",
          goal: null,
          lastSeenAt: new Date("2026-12-22T00:00:00Z"),
        },
      ],
    });
    getLatestNbuRates.mockResolvedValueOnce(usdRate);

    const res = makeRes();
    await jarsHandler(makeReq(), res);

    const body = res.body as Array<Record<string, unknown>>;
    expect(body[0]!["balance"]).toBe(100000);
    expect(body[0]!["fxRate"]).toEqual({
      uahPerUnit: 41.5,
      date: "2026-12-21",
    });
  });

  it("без курсу поле не зʼявляється: рахунок лишається поза капіталом", async () => {
    queryMock.mockResolvedValueOnce({ rows: [account("usd", 840)] });

    const res = makeRes();
    await accountsHandler(makeReq(), res);

    expect((res.body as unknown[])[0]).not.toHaveProperty("fxRate");
  });

  it("збій курсу не забирає список рахунків: рядки йдуть без курсу", async () => {
    queryMock.mockResolvedValueOnce({ rows: [account("usd", 840)] });
    getLatestNbuRates.mockRejectedValueOnce(new Error("nbu_fx_rate down"));

    const res = makeRes();
    await accountsHandler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    const body = res.body as Array<Record<string, unknown>>;
    expect(body[0]!["monoAccountId"]).toBe("usd");
    expect(body[0]).not.toHaveProperty("fxRate");
  });
});

describe("jarsHandler", () => {
  it("returns jars for authenticated user", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoJarId: "jar1",
          sendId: null,
          title: "На відпустку",
          description: null,
          currencyCode: 980,
          balance: 50000,
          goal: 200000,
          lastSeenAt: new Date("2025-01-01T00:00:00Z"),
        },
      ],
    });

    const res = makeRes();
    await jarsHandler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    const body = res.body as Array<Record<string, unknown>>;
    expect(body).toHaveLength(1);
    expect(body[0]!["monoJarId"]).toBe("jar1");
    expect(body[0]!["lastSeenAt"]).toBe("2025-01-01T00:00:00.000Z");
  });

  it("returns empty array when no jars", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await jarsHandler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("returns 401 if no user", async () => {
    const res = makeRes();
    await jarsHandler({ query: {} } as unknown as Request, res);

    expect(res.statusCode).toBe(401);
  });

  it("coerces bigint string columns (balance, goal) to numbers", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoJarId: "jar1",
          sendId: null,
          title: "Ремонт",
          description: null,
          currencyCode: 980,
          balance: "123450",
          goal: "500000",
          lastSeenAt: new Date("2025-01-01T00:00:00Z"),
        },
      ],
    });

    const res = makeRes();
    await jarsHandler(makeReq(), res);

    const body = res.body as Array<Record<string, unknown>>;
    expect(body[0]!["balance"]).toBe(123450);
    expect(body[0]!["goal"]).toBe(500000);
    expect(typeof body[0]!["balance"]).toBe("number");
    expect(typeof body[0]!["goal"]).toBe("number");
  });

  it("preserves null balance/goal", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoJarId: "jar1",
          sendId: null,
          title: null,
          description: null,
          currencyCode: 980,
          balance: null,
          goal: null,
          lastSeenAt: new Date("2025-01-01T00:00:00Z"),
        },
      ],
    });

    const res = makeRes();
    await jarsHandler(makeReq(), res);

    const body = res.body as Array<Record<string, unknown>>;
    expect(body[0]!["balance"]).toBeNull();
    expect(body[0]!["goal"]).toBeNull();
  });
});

describe("transactionsHandler", () => {
  beforeEach(() => {
    // Другий запит сторінки (надгробки `deletedIds`) за замовчуванням порожній.
    queryMock.mockReset();
    queryMock.mockResolvedValue({ rows: [] });
  });

  function oneRow(id: string, time: string) {
    return {
      userId: "user_1",
      monoAccountId: "acc1",
      monoTxId: id,
      time: new Date(time),
      amount: -100,
      operationAmount: -100,
      currencyCode: 980,
      mcc: null,
      originalMcc: null,
      hold: false,
      description: "t",
      comment: null,
      cashbackAmount: null,
      commissionRate: null,
      balance: 1,
      receiptId: null,
      invoiceId: null,
      counterEdrpou: null,
      counterIban: null,
      counterName: null,
      categorySlug: null,
      categoryOverridden: false,
      source: "webhook",
      receivedAt: new Date("2025-01-15T00:00:00Z"),
    };
  }

  it("deletedIds: надгробки soft-deleted у межах сторінки; на останній сторінці нижньої межі немає", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [oneRow("tx_1", "2025-01-15T12:00:00Z")],
    });
    queryMock.mockResolvedValueOnce({ rows: [{ id: "tx_x" }, { id: "tx_y" }] });

    const res = makeRes();
    await transactionsHandler(makeReq({ accountId: "acc1" }), res);

    const body = res.body as { deletedIds?: string[]; nextCursor: unknown };
    expect(body.deletedIds).toEqual(["tx_x", "tx_y"]);
    expect(body.nextCursor).toBeNull();
    const [sql, params] = queryMock.mock.calls.at(-1)!;
    expect(String(sql)).toMatch(/t\.deleted_at IS NOT NULL/);
    // нижньої межі (останній елемент сторінки) немає: сторінка остання
    expect(String(sql)).not.toMatch(/mono_tx_id >= /);
    expect(params).toEqual(["user_1", "acc1", 500]);
  });

  it("deletedIds: сторінка з наступною має нижню межу = останній елемент (включно), курсор = верхня", async () => {
    const rows = [
      oneRow("tx_3", "2025-01-15T12:00:00Z"),
      oneRow("tx_2", "2025-01-15T11:00:00Z"),
    ];
    queryMock.mockResolvedValueOnce({ rows });
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await transactionsHandler(
      makeReq({ limit: "1", cursor: "2025-01-16T00:00:00.000Z:tx_9" }),
      res,
    );

    const body = res.body as { deletedIds?: string[]; nextCursor: string };
    expect(body.deletedIds).toBeUndefined();
    expect(body.nextCursor).toBe("2025-01-15T12:00:00.000Z:tx_3");
    const [sql, params] = queryMock.mock.calls.at(-1)!;
    expect(String(sql)).toMatch(/t\.mono_tx_id < /);
    expect(String(sql)).toMatch(/t\.mono_tx_id >= /);
    expect(params).toEqual([
      "user_1",
      "2025-01-16T00:00:00.000Z",
      "tx_9",
      "2025-01-15T12:00:00.000Z",
      "tx_3",
      500,
    ]);
  });

  it("returns transactions with cursor pagination", async () => {
    const rows = Array.from({ length: 51 }, (_, i) => ({
      userId: "user_1",
      monoAccountId: "acc1",
      monoTxId: `tx_${i}`,
      time: new Date(
        `2025-01-15T${String(12 - Math.floor(i / 6)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00Z`,
      ),
      amount: -(i + 1) * 100,
      operationAmount: -(i + 1) * 100,
      currencyCode: 980,
      mcc: null,
      originalMcc: null,
      hold: false,
      description: `tx ${i}`,
      comment: null,
      cashbackAmount: null,
      commissionRate: null,
      balance: 100000 - i * 100,
      receiptId: null,
      invoiceId: null,
      counterEdrpou: null,
      counterIban: null,
      counterName: null,
      categorySlug: null,
      categoryOverridden: false,
      source: "backfill",
      receivedAt: new Date("2025-01-15T00:00:00Z"),
    }));

    queryMock.mockResolvedValueOnce({ rows });

    const res = makeRes();
    await transactionsHandler(makeReq({}), res);

    expect(res.statusCode).toBe(200);
    const body = res.body as { data: unknown[]; nextCursor: string | null };
    expect(body.data).toHaveLength(50);
    expect(body.nextCursor).toBeTruthy();
  });

  it("returns null nextCursor when no more results", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoAccountId: "acc1",
          monoTxId: "tx_1",
          time: new Date("2025-01-15T12:00:00Z"),
          amount: -100,
          operationAmount: -100,
          currencyCode: 980,
          mcc: null,
          originalMcc: null,
          hold: false,
          description: "test",
          comment: null,
          cashbackAmount: null,
          commissionRate: null,
          balance: 100000,
          receiptId: null,
          invoiceId: null,
          counterEdrpou: null,
          counterIban: null,
          counterName: null,
          categorySlug: null,
          categoryOverridden: false,
          source: "webhook",
          receivedAt: new Date("2025-01-15T00:00:00Z"),
        },
      ],
    });

    const res = makeRes();
    await transactionsHandler(makeReq({}), res);

    expect(res.statusCode).toBe(200);
    const body = res.body as { data: unknown[]; nextCursor: string | null };
    expect(body.data).toHaveLength(1);
    expect(body.nextCursor).toBeNull();
  });

  it("applies from/to/accountId filters", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await transactionsHandler(
      makeReq({
        from: "2025-01-01T00:00:00Z",
        to: "2025-01-31T23:59:59Z",
        accountId: "acc1",
      }),
      res,
    );

    expect(res.statusCode).toBe(200);
    const sql = queryMock!.mock.calls[0]![0] as string;
    expect(sql).toContain("t.time >=");
    expect(sql).toContain("t.time <=");
    expect(sql).toContain("t.mono_account_id =");
  });

  it("віддає операції валютних рахунків з гривневою сумою і курсом НБУ (finyk-fx-nbu)", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoAccountId: "usd1",
          monoTxId: "tx-usd",
          time: new Date("2026-11-24T10:00:00Z"),
          amount: "-10000",
          operationAmount: "-10000",
          currencyCode: 840,
          mcc: 5411,
          originalMcc: 5411,
          hold: false,
          description: "Shop",
          comment: null,
          cashbackAmount: null,
          commissionRate: null,
          balance: "50000",
          receiptId: null,
          invoiceId: null,
          counterEdrpou: null,
          counterIban: null,
          counterName: null,
          categorySlug: "groceries",
          categoryOverridden: false,
          source: "webhook",
          receivedAt: new Date("2026-11-24T10:00:01Z"),
          accountCurrencyCode: 840,
          amountUah: "-415000",
          fxUahPerUnit: "41.500000",
          fxDate: "2026-11-24",
        },
      ],
    });

    const res = makeRes();
    await transactionsHandler(makeReq({}), res);

    expect(res.statusCode).toBe(200);
    expect(fillMissingAmountUah).toHaveBeenCalledWith("user_1");
    const sql = (queryMock!.mock.calls[0]![0] as string).replace(/\s+/g, " ");
    expect(sql).not.toContain("NOT EXISTS");
    expect(sql).toContain("LEFT JOIN nbu_fx_rate r");
    const body = res.body as { data: Array<Record<string, unknown>> };
    expect(body.data[0]).toMatchObject({
      amount: -10000,
      accountCurrencyCode: 840,
      amountUah: -415000,
      fxRate: { uahPerUnit: 41.5, date: "2026-11-24" },
    });
  });

  it("не добирає курс на наступних сторінках", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    const res = makeRes();
    await transactionsHandler(
      makeReq({ cursor: "2026-11-24T10:00:00.000Z:tx-1" }),
      res,
    );
    expect(fillMissingAmountUah).not.toHaveBeenCalled();
  });

  it("applies cursor filter", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await transactionsHandler(
      makeReq({
        cursor: "2025-01-15T12:00:00.000Z:tx_25",
      }),
      res,
    );

    expect(res.statusCode).toBe(200);
    const sql = queryMock!.mock.calls[0]![0] as string;
    expect(sql).toContain("t.time <");
    expect(sql).toContain("t.mono_tx_id <");
    const params = queryMock!.mock.calls[0]![1] as unknown[];
    expect(params).toContain("2025-01-15T12:00:00.000Z");
    expect(params).toContain("tx_25");
  });

  // id операції може містити «:» (схема вебхука приймає будь-який рядок):
  // ділення на останній двокрапці відправляло хвіст id у час, і Postgres
  // падав з 500 на наступній сторінці.
  it("курсор з двокрапкою в id: час і id розділено на першому `Z:`", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await transactionsHandler(
      makeReq({ cursor: "2025-01-15T12:00:00.000Z:ab:Z:cd" }),
      res,
    );

    expect(res.statusCode).toBe(200);
    const params = queryMock!.mock.calls[0]![1] as unknown[];
    expect(params).toContain("2025-01-15T12:00:00.000Z");
    expect(params).toContain("ab:Z:cd");
  });

  it.each(["no-colon", "abcZ:tx", "2025-13-45T99:00:00.000Z:tx", ":tx"])(
    "нечитний курсор %s: 400 без запиту в БД",
    async (cursor) => {
      const res = makeRes();
      await transactionsHandler(makeReq({ cursor }), res);

      expect(res.statusCode).toBe(400);
      expect(queryMock).not.toHaveBeenCalled();
    },
  );

  it("returns 401 if no user", async () => {
    const res = makeRes();
    await transactionsHandler({ query: {} } as unknown as Request, res);

    expect(res.statusCode).toBe(401);
  });

  it("coerces bigint string columns (amount, balance, etc.) to numbers", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoAccountId: "acc1",
          monoTxId: "tx_1",
          time: new Date("2025-01-15T12:00:00Z"),
          amount: "-12345",
          operationAmount: "-12345",
          currencyCode: 980,
          mcc: 5411,
          originalMcc: 5411,
          hold: false,
          description: "test",
          comment: null,
          cashbackAmount: "100",
          commissionRate: "0",
          balance: "987654",
          receiptId: null,
          invoiceId: null,
          counterEdrpou: null,
          counterIban: null,
          counterName: null,
          categorySlug: "groceries",
          categoryOverridden: false,
          source: "webhook",
          receivedAt: new Date("2025-01-15T00:00:00Z"),
        },
      ],
    });

    const res = makeRes();
    await transactionsHandler(makeReq({}), res);

    const body = res.body as { data: Array<Record<string, unknown>> };
    const tx = body.data[0];
    expect(tx!["amount"]).toBe(-12345);
    expect(tx!["operationAmount"]).toBe(-12345);
    expect(tx!["cashbackAmount"]).toBe(100);
    expect(tx!["commissionRate"]).toBe(0);
    expect(tx!["balance"]).toBe(987654);
    expect(typeof tx!["amount"]).toBe("number");
    expect(typeof tx!["commissionRate"]).toBe("number");
  });

  it("transactionsHandler response shape matches snapshot", async () => {
    // Fixture simulates node-postgres returning BIGINT columns as strings.
    // amount, operation_amount, cashback_amount, commission_rate, balance
    // are all BIGINT in the DB and arrive as strings from pg.
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "user_1",
          monoAccountId: "acct_black",
          monoTxId: "AbCdEfGhIj",
          time: new Date("2025-06-15T14:23:11Z"),
          amount: "-8900",
          operationAmount: "-8900",
          currencyCode: 980,
          mcc: 5411,
          originalMcc: 5411,
          hold: false,
          description: "АТБ-Маркет",
          comment: "продукти",
          cashbackAmount: "89",
          commissionRate: "0",
          balance: "4567800",
          receiptId: "XXXX-XXXX-XXXX-XXXX",
          invoiceId: null,
          counterEdrpou: "12345678",
          counterIban: "UA111222333444555666777888999",
          counterName: "ТОВ АТБ-МАРКЕТ",
          categorySlug: "groceries",
          categoryOverridden: false,
          source: "webhook",
          receivedAt: new Date("2025-06-15T14:23:12Z"),
        },
        {
          userId: "user_1",
          monoAccountId: "acct_black",
          monoTxId: "KlMnOpQrSt",
          time: new Date("2025-06-15T11:05:00Z"),
          amount: "-250000",
          operationAmount: "-250000",
          currencyCode: 980,
          mcc: 4829,
          originalMcc: null,
          hold: true,
          description: "Переказ на картку",
          comment: null,
          cashbackAmount: null,
          commissionRate: null,
          balance: "4817800",
          receiptId: null,
          invoiceId: null,
          counterEdrpou: null,
          counterIban: null,
          counterName: "Іваненко Петро",
          categorySlug: null,
          categoryOverridden: true,
          source: "backfill",
          receivedAt: new Date("2025-06-15T12:00:00Z"),
        },
      ],
    });

    const res = makeRes();
    await transactionsHandler(makeReq({}), res);

    expect(res.body).toMatchSnapshot();
  });
});
