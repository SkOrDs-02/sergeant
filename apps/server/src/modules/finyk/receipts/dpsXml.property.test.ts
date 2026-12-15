import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import {
  RECEIPT_DRAFT_ITEMS_MAX,
  ReceiptDraftResponseSchema,
} from "@sergeant/shared";

const dpsMocks = vi.hoisted(() => ({ fetchDpsCheckXml: vi.fn() }));
vi.mock("./dpsClient.js", () => ({
  fetchDpsCheckXml: dpsMocks.fetchDpsCheckXml,
}));

import lookupReceiptHandler from "./lookup.js";
import { parseDpsCheckXml } from "./dpsXml.js";
import { isOperationalError } from "../../../obs/errors.js";

/**
 * Стрес парсера ДПС-чека через справжній `lookupReceiptHandler`. Оракул:
 * будь-який XML від реєстру дає або 200 з тілом, яке проходить
 * `ReceiptDraftResponseSchema`, або операційну помилку (502
 * `DPS_PARSE_ERROR`). Невловлений `ZodError` власної відповіді означає 500
 * для людини, яка просто відсканувала QR.
 */

const QR = {
  fn: "4000123456",
  id: "RRO001",
  date: "20260115",
  time: "143210",
  sm: "150.00",
};

async function lookup(xml: string): Promise<{ status: number; body: unknown }> {
  dpsMocks.fetchDpsCheckXml.mockResolvedValueOnce({ status: "ok", xml });
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  try {
    await lookupReceiptHandler(
      { body: QR } as unknown as Request,
      res as unknown as Response,
    );
  } catch (err) {
    if (isOperationalError(err)) {
      return { status: (err as { status: number }).status, body: null };
    }
    throw err;
  }
  return { status: res.statusCode, body: res.body };
}

async function expectControlled(xml: string): Promise<void> {
  const { status, body } = await lookup(xml);
  if (status !== 200) {
    expect(status).toBe(502);
    return;
  }
  const parsed = ReceiptDraftResponseSchema.safeParse(body);
  expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
}

function check(opts: {
  head?: Partial<Record<string, string>>;
  rows?: string[];
}): string {
  const head = {
    ORGNM: "АТБ-Маркет",
    ORGTIN: "30487219",
    ORDERTAXNUM: "4000123456",
    ORDATE: "15012026",
    ORTIME: "143210",
    SUM: "15000",
    ...opts.head,
  };
  const headXml = Object.entries(head)
    .map(([tag, v]) => `<${tag}>${v}</${tag}>`)
    .join("");
  const rows = opts.rows ?? [
    `<ROW ROWNUM="1"><NAME>Хліб</NAME><AMOUNT>1</AMOUNT><PRICE>15000</PRICE><COST>15000</COST></ROW>`,
  ];
  return `<CHECK><CHECKHEAD>${headXml}</CHECKHEAD><CHECKBODY>${rows.join("")}</CHECKBODY></CHECK>`;
}

/** Текст без розмітки XML; `size: "max"`, бо дефолтний розмір fast-check
 * майже ніколи не доходить до меж схеми (300 символів). */
const leafText = (maxLength: number) =>
  fc
    .string({ unit: "grapheme", maxLength, size: "max" })
    .map((s) => s.replace(/[<>&]/g, ""));

beforeEach(() => {
  dpsMocks.fetchDpsCheckXml.mockReset();
});

describe("lookup ДПС: прийнятий чек завжди проходить схему draft-у", () => {
  it("довільний текст у листових тегах шапки", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          ORGNM: leafText(400),
          ORGTIN: leafText(60),
          ORDERTAXNUM: leafText(100),
          ORDATE: fc.oneof(fc.stringMatching(/^\d{8}$/), leafText(12)),
          ORTIME: fc.oneof(fc.stringMatching(/^\d{4,6}$/), leafText(8)),
          SUM: fc.oneof(
            fc.integer({ min: -2e9, max: 2e9 }).map(String),
            leafText(20),
          ),
        }),
        (head) => expectControlled(check({ head })),
      ),
      { numRuns: 300, endOnFailure: true },
    );
  });

  it("довільні рядки товарів (назва, кількість, ціна, ROWNUM)", async () => {
    const row = fc
      .record({
        rownum: fc.oneof(
          fc.integer({ min: -5, max: 20_000 }),
          fc.constant(NaN),
        ),
        name: leafText(400),
        amount: fc.oneof(fc.double().map(String), leafText(10)),
        price: fc.oneof(fc.integer().map(String), leafText(12)),
        cost: fc.option(fc.oneof(fc.integer().map(String), leafText(12))),
      })
      .map(
        (r) =>
          `<ROW ROWNUM="${r.rownum}"><NAME>${r.name}</NAME><AMOUNT>${r.amount}</AMOUNT><PRICE>${r.price}</PRICE>${r.cost === null ? "" : `<COST>${r.cost}</COST>`}</ROW>`,
      );
    await fc.assert(
      fc.asyncProperty(fc.array(row, { maxLength: 30 }), (rows) =>
        expectControlled(check({ rows })),
      ),
      { numRuns: 150, endOnFailure: true },
    );
  });

  it("сирі байти замість XML дають 502, а не 500", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ unit: "binary", maxLength: 2000 }), (s) =>
        expectControlled(s),
      ),
      { numRuns: 200, endOnFailure: true },
    );
  });
});

describe("lookup ДПС: прицільні межі контракту draft-у", () => {
  it("назва товару довша за 300 символів не валить відповідь", async () => {
    await expectControlled(
      check({
        rows: [
          `<ROW ROWNUM="1"><NAME>${"Б".repeat(301)}</NAME><AMOUNT>1</AMOUNT><PRICE>100</PRICE></ROW>`,
        ],
      }),
    );
  });

  it("назва магазину довша за 300 символів не валить відповідь", async () => {
    await expectControlled(check({ head: { ORGNM: "М".repeat(301) } }));
  });

  it("порожній ORDERTAXNUM: draft бере fn із QR, а не порожній рядок", async () => {
    const { body } = await lookup(check({ head: { ORDERTAXNUM: "" } }));
    expect((body as { draft: { fiscalNum: string } }).draft.fiscalNum).toBe(
      QR.fn,
    );
  });

  it("порожній ORGTIN не дає порожнього storeTaxId", async () => {
    await expectControlled(check({ head: { ORGTIN: "" } }));
  });

  it("ORGTIN і ORDERTAXNUM понад межі схеми не валять відповідь", async () => {
    await expectControlled(
      check({ head: { ORGTIN: "1".repeat(33), ORDERTAXNUM: "9".repeat(65) } }),
    );
  });

  it("неіснуючий день (31 лютого) не стає 3 березня", () => {
    const parsed = parseDpsCheckXml(check({ head: { ORDATE: "31022026" } }));
    if (parsed) {
      expect(parsed.purchasedAt.toISOString().slice(0, 7)).toBe("2026-02");
    }
  });

  it("година 99 у ORTIME не зсуває день покупки", () => {
    const parsed = parseDpsCheckXml(
      check({ head: { ORDATE: "15012026", ORTIME: "995959" } }),
    );
    expect(parsed?.purchasedAt.toISOString().slice(0, 10)).toBe("2026-01-15");
  });

  it("година 99 наприкінці 2100 року не виводить дату за межі схеми", async () => {
    await expectControlled(
      check({ head: { ORDATE: "31122100", ORTIME: "995959" } }),
    );
  });

  it("XML, який парсер приймає (до 512 KB), не перевищує межу rawPayload", async () => {
    const rows = Array.from(
      { length: RECEIPT_DRAFT_ITEMS_MAX + 50 },
      (_, i) =>
        `<ROW ROWNUM="${i + 1}"><NAME>${"Товар ".repeat(150)}${i}</NAME><AMOUNT>1</AMOUNT><PRICE>100</PRICE></ROW>`,
    );
    const xml = check({ rows });
    expect(Buffer.byteLength(xml)).toBeLessThan(512 * 1024);
    await expectControlled(xml);
  });

  it("ReDoS: 400 KB незакритих тегів парситься швидко", () => {
    const xml = `<CHECK><CHECKHEAD>${"<ORGNM ".repeat(50_000)}</CHECKHEAD><CHECKBODY>${"<ROW>".repeat(10_000)}`;
    const started = performance.now();
    parseDpsCheckXml(xml);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
