import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { ImportStatementPreviewResponseSchema } from "@sergeant/shared";

const dbMocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../../../db.js", () => ({ default: { query: dbMocks.query } }));

import statementPreviewHandler from "./statementPreview.js";
import { STATEMENT_MAX_DATA_ROWS } from "./statementFile.js";
import { isOperationalError } from "../../../obs/errors.js";

/**
 * Стрес превʼю виписки на ворожих файлах. Оракул: хендлер або віддає 200 з
 * тілом, що проходить `ImportStatementPreviewResponseSchema`, або кидає
 * операційну 4xx. Будь-що інше (невловлений `ZodError` власної відповіді,
 * `TypeError` з парсера) означає 500 на весь файл людини.
 */

const MONO_HEADER =
  "Дата i час операції,Деталі операції,МСС,Сума в валюті картки (UAH),Сума в валюті операції,Валюта операції,Курс обміну,Сума комісій (UAH),Сума кешбеку (UAH),Залишок після операції";

type Outcome =
  | { kind: "ok"; body: unknown }
  | { kind: "rejected"; status: number; message: string };

async function preview(body: unknown): Promise<Outcome> {
  let captured: unknown;
  const res = {
    status() {
      return this;
    },
    json(payload: unknown) {
      captured = payload;
      return this;
    },
  };
  try {
    await statementPreviewHandler(
      { user: { id: "u1" }, body } as unknown as Request,
      res as unknown as Response,
    );
  } catch (err) {
    if (!isOperationalError(err)) throw err;
    const e = err as { status: number; message: string };
    return { kind: "rejected", status: e.status, message: e.message };
  }
  return { kind: "ok", body: captured };
}

async function expectControlled(body: unknown): Promise<void> {
  const out = await preview(body);
  if (out.kind === "rejected") {
    expect(out.status).toBeGreaterThanOrEqual(400);
    expect(out.status).toBeLessThan(500);
    return;
  }
  const parsed = ImportStatementPreviewResponseSchema.safeParse(out.body);
  expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
}

beforeEach(() => {
  dbMocks.query.mockReset();
  dbMocks.query.mockResolvedValue({ rows: [] });
});

/** Клітинка, яка ламає CSV, суму, дату або схему відповіді. */
const hostileCell = fc.oneof(
  fc.constantFrom(
    "",
    '"',
    '""',
    '"незакрита',
    '=HYPERLINK("http://x")',
    "+380501234567",
    "@SUM(A1)",
    "-0,00",
    "1 234,56",
    "1.234,56",
    "1,234.56",
    "1,234",
    "-99999999999.99",
    "999999999999999999999",
    "0",
    "(95,50)",
    "31.02.2026 10:00:00",
    "00.00.0000",
    "01.01.1969 00:00:00",
    "01.01.2101 00:00:00",
    "﻿15.01.2026 10:00:00",
    "\u0000",
    "\ud800",
    "4829",
    "6011",
    "-1e308",
  ),
  fc.string({ unit: "grapheme", maxLength: 500, size: "max" }),
  fc.stringMatching(/^-?\d{1,12}([.,]\d{0,4})?$/),
  fc
    .date({ min: new Date("1960-01-01"), max: new Date("2110-01-01") })
    .map((d) => {
      const p = (n: number) => String(n).padStart(2, "0");
      return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} 10:00:00`;
    }),
);

function csvLine(cells: string[]): string {
  return cells
    .map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c))
    .join(",");
}

const eol = fc.constantFrom("\n", "\r\n", "\r");

describe("statement preview: ворожий CSV під заголовком mono", () => {
  it("будь-які клітинки в будь-яких колонках дають 200 зі схемою або 4xx", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(hostileCell, { minLength: 0, maxLength: 12 }), {
          minLength: 1,
          maxLength: 25,
        }),
        eol,
        fc.boolean(),
        async (rows, newline, bom) => {
          const text =
            (bom ? "﻿" : "") +
            [MONO_HEADER, ...rows.map(csvLine)].join(newline);
          await expectControlled({ csv_text: text });
        },
      ),
      { numRuns: 250, endOnFailure: true },
    );
  });

  it("сирий текст без структури (лапки, переноси, розділювачі)", async () => {
    const chunk = fc.oneof(
      fc.constantFrom(
        '"',
        ",",
        ";",
        "\t",
        "\n",
        "\r\n",
        "\r",
        "﻿",
        "Дата",
        "Сума",
      ),
      fc.string({ maxLength: 20 }),
    );
    await fc.assert(
      fc.asyncProperty(
        fc
          .array(chunk, { minLength: 1, maxLength: 200 })
          .map((a) => a.join("")),
        async (text) => {
          fc.pre(text.length > 0);
          await expectControlled({ csv_text: text });
        },
      ),
      { numRuns: 250, endOnFailure: true },
    );
  });

  it("довільні байти як файл (base64) дають 200 або 4xx", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 1, maxLength: 4000 }),
        async (bytes) => {
          await expectControlled({
            file_base64: Buffer.from(bytes).toString("base64"),
          });
        },
      ),
      { numRuns: 150, endOnFailure: true },
    );
  });

  it("власний mapping з довільними іменами колонок і дебет/кредит", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(hostileCell, { minLength: 4, maxLength: 4 }), {
          minLength: 1,
          maxLength: 15,
        }),
        fc.option(fc.boolean()),
        fc.boolean(),
        async (rows, decimalComma, withCredit) => {
          const text = [
            "Date,Debit,Credit,Description",
            ...rows.map(csvLine),
          ].join("\n");
          await expectControlled({
            csv_text: text,
            mapping: {
              dateCol: "Date",
              amountCol: "Debit",
              ...(withCredit ? { creditCol: "Credit" } : {}),
              descriptionCol: "Description",
              ...(decimalComma === null ? {} : { decimalComma }),
            },
          });
        },
      ),
      { numRuns: 200, endOnFailure: true },
    );
  });
});

describe("statement preview: межі розміру", () => {
  function monoRows(n: number): string {
    const row =
      "15.01.2026 10:00:00,Кава,5814,-50.00,-50.00,UAH,1,0.00,0.00,100.00";
    return Array.from({ length: n }, () => row).join("\n");
  }

  it(`рівно ${STATEMENT_MAX_DATA_ROWS} рядків даних з фінальним переносом проходять (csv_text)`, async () => {
    const text = `${MONO_HEADER}\n${monoRows(STATEMENT_MAX_DATA_ROWS)}\n`;
    const out = await preview({ csv_text: text });
    expect(out.kind === "rejected" ? out.message : "ok").toBe("ok");
  });

  it(`рівно ${STATEMENT_MAX_DATA_ROWS} рядків даних з фінальним переносом проходять (file_base64)`, async () => {
    const text = `${MONO_HEADER}\n${monoRows(STATEMENT_MAX_DATA_ROWS)}\n`;
    const out = await preview({
      file_base64: Buffer.from(text, "utf8").toString("base64"),
    });
    expect(out.kind === "rejected" ? out.message : "ok").toBe("ok");
  });

  it(`${STATEMENT_MAX_DATA_ROWS + 1} рядків даних відхиляються 400 в обох гілках`, async () => {
    const text = `${MONO_HEADER}\n${monoRows(STATEMENT_MAX_DATA_ROWS + 1)}`;
    const a = await preview({ csv_text: text });
    const b = await preview({
      file_base64: Buffer.from(text, "utf8").toString("base64"),
    });
    expect(a).toMatchObject({ kind: "rejected", status: 400 });
    expect(b).toMatchObject({ kind: "rejected", status: 400 });
  });

  it("10 тис. однакових покупок: occurrenceIndex у межах схеми і всі різні", async () => {
    const text = `${MONO_HEADER}\n${monoRows(STATEMENT_MAX_DATA_ROWS)}`;
    const out = await preview({ csv_text: text });
    expect(out.kind).toBe("ok");
    const body = ImportStatementPreviewResponseSchema.parse(
      out.kind === "ok" ? out.body : null,
    );
    const indices = new Set(body.rows.map((r) => r.occurrenceIndex));
    expect(indices.size).toBe(STATEMENT_MAX_DATA_ROWS);
  });

  it("ReDoS: незакрита лапка на 1 МБ і рядок на 100 тис. колонок під стелею часу", async () => {
    const started = performance.now();
    await expectControlled({
      csv_text: `${MONO_HEADER}\n"${"x".repeat(1_000_000)}`,
    });
    await expectControlled({
      csv_text: `${MONO_HEADER}\n${",".repeat(100_000)}`,
    });
    await expectControlled({
      csv_text: `${"a,".repeat(100_000)}\n${"1,".repeat(100_000)}`,
    });
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  it("опис на 100 тис. символів обрізається, а не валить файл", async () => {
    const text = `${MONO_HEADER}\n15.01.2026 10:00:00,${"Ж".repeat(100_000)},5411,-50.00,-50.00,UAH,1,0,0,0`;
    const out = await preview({ csv_text: text });
    expect(out.kind).toBe("ok");
  });
});
