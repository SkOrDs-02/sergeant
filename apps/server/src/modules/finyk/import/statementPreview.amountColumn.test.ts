import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { makeXlsx } from "@sergeant/tabular-import/__fixtures__/makeXlsx";

// Той самий каркас, що в statementPreview.test.ts: БД замокана, дублікатів немає.
const dbMocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../../../db.js", () => ({ default: { query: dbMocks.query } }));

import statementPreviewHandler from "./statementPreview.js";
import { STATEMENT_MAX_DATA_ROWS } from "./statementFile.js";

interface PreviewBody {
  profile: string;
  rows: Array<{ amountKopiykas: number; direction: string }>;
  skipped: Array<{ line: number; reason: string }>;
}

async function preview(body: unknown): Promise<PreviewBody> {
  let out: unknown;
  const res = {
    status() {
      return this;
    },
    json(p: unknown) {
      out = p;
      return this;
    },
  } as unknown as Response;
  await statementPreviewHandler(
    { user: { id: "u1" }, body } as unknown as Request,
    res,
  );
  return out as PreviewBody;
}

beforeEach(() => {
  dbMocks.query.mockReset();
  dbMocks.query.mockResolvedValue({ rows: [] });
});

const MAPPING = {
  dateCol: "When",
  amountCol: "Sum",
  descriptionCol: "What",
};

function csv(amounts: string[]): string {
  return [
    "When;What;Sum",
    ...amounts.map((a, i) => `0${i + 1}.08.2026;Shop ${i};${a}`),
  ].join("\n");
}

describe("statementPreview: роздільник по колонці (data-31)", () => {
  it("колонка з копійками (кома): «1,234» не імпортується мовчки, решта ок", async () => {
    // Дефолт ColumnMapper decimalComma:true: раніше «1,234» ставало 1,23 ₴.
    const body = await preview({
      csv_text: csv(["-12,50", "-1,234", "-1 234,56", "-7"]),
      mapping: { ...MAPPING, decimalComma: true },
    });
    expect(body.rows.map((r) => r.amountKopiykas)).toEqual([1250, 123456, 700]);
    expect(body.skipped).toEqual([{ line: 3, reason: "unparsed_amount" }]);
  });

  it("колонка з копійками (крапка) і комою тисяч: «1,234.56» не псується хибною підказкою", async () => {
    const body = await preview({
      csv_text: csv(["-12.50", "-1,234.56", "-2,500.00", "-1,234"]),
      mapping: { ...MAPPING, decimalComma: true },
    });
    // «-1,234» у колонці з крапкою-десятковою: кома тисячна ⇒ 1234 грн.
    expect(body.rows.map((r) => r.amountKopiykas)).toEqual([
      1250, 123456, 250000, 123400,
    ]);
    expect(body.skipped).toEqual([]);
  });

  it("колонка без копійок: «1,234» без явної підказки відхиляється, «1234» ні", async () => {
    const body = await preview({
      csv_text: csv(["-1234", "-1,234", "-500"]),
      mapping: MAPPING,
    });
    expect(body.rows.map((r) => r.amountKopiykas)).toEqual([123400, 50000]);
    expect(body.skipped).toEqual([{ line: 3, reason: "unparsed_amount" }]);
  });

  it("колонка без копійок: свідомий decimalComma:false читає «1,234» як 1234 грн", async () => {
    const body = await preview({
      csv_text: csv(["-1234", "-1,234", "-500"]),
      mapping: { ...MAPPING, decimalComma: false },
    });
    expect(body.rows.map((r) => r.amountKopiykas)).toEqual([
      123400, 123400, 50000,
    ]);
    expect(body.skipped).toEqual([]);
  });

  it("англомовна колонка «1,234,567.00» не стає в 1000 разів меншою", async () => {
    const body = await preview({
      csv_text: csv(["-1,234,567.00", "-1,234"]),
      mapping: MAPPING,
    });
    expect(body.rows.map((r) => r.amountKopiykas)).toEqual([123456700, 123400]);
    expect(body.skipped).toEqual([]);
  });

  it("mixed-колонка (кома й крапка копійок): неоднозначне відхиляється", async () => {
    const body = await preview({
      csv_text: csv(["-12,50", "-12.50", "-1,234"]),
      mapping: MAPPING,
    });
    expect(body.rows.map((r) => r.amountKopiykas)).toEqual([1250, 1250]);
    expect(body.skipped).toEqual([{ line: 4, reason: "unparsed_amount" }]);
  });

  it("колонки дебет/кредит ділять один висновок про роздільник", async () => {
    const text = [
      "When;What;Debit;Credit",
      "01.08.2026;A;1,234;",
      "02.08.2026;B;;12,50",
    ].join("\n");
    const body = await preview({
      csv_text: text,
      mapping: { ...MAPPING, amountCol: "Debit", creditCol: "Credit" },
    });
    expect(body.rows).toEqual([
      expect.objectContaining({ amountKopiykas: 1250, direction: "income" }),
    ]);
    expect(body.skipped).toEqual([{ line: 2, reason: "unparsed_amount" }]);
  });

  it("пропускає службовий рядок зі значенням лише в немапованій колонці", async () => {
    const body = await preview({
      csv_text: [
        "When;What;Sum;Примітка",
        "01.08.2026;Кава;-34,50;",
        ";;;Проміжний розділ",
        "02.08.2026;Повернення;12,34;",
      ].join("\n"),
      mapping: MAPPING,
    });

    expect(body.rows).toMatchObject([
      { date: "2026-08-01", amountKopiykas: 3450, direction: "expense" },
      { date: "2026-08-02", amountKopiykas: 1234, direction: "income" },
    ]);
    expect(body.skipped).toEqual([{ line: 3, reason: "empty" }]);
  });

  it("пропускає позначку «н/д» в єдиній заповненій колонці кредиту", async () => {
    const body = await preview({
      csv_text: [
        "When;What;Debit;Credit",
        "2026-08-16;Очікується сума;;н/д",
        "2026-08-17;Повернення;;12,34",
      ].join("\n"),
      mapping: { ...MAPPING, amountCol: "Debit", creditCol: "Credit" },
    });

    expect(body.rows).toEqual([
      expect.objectContaining({
        date: "2026-08-17",
        amountKopiykas: 1234,
        direction: "income",
      }),
    ]);
    expect(body.skipped).toEqual([{ line: 2, reason: "unparsed_amount" }]);
  });

  it("Mono CSV без хвостової клітинки MCC підказує категорію з опису", async () => {
    const body = await preview({
      csv_text: [
        "Дата i час операції;Деталі операції;Сума в валюті картки (UAH);МСС",
        "16.08.2026 14:32:10;АТБ;-75.50",
      ].join("\n"),
    });

    expect(body.profile).toBe("mono");
    expect(body.rows).toEqual([
      {
        date: "2026-08-16",
        amountKopiykas: 7550,
        direction: "expense",
        description: "АТБ",
        categoryHint: "food",
        occurrenceIndex: 0,
      },
    ]);
    expect(body.skipped).toEqual([]);
  });

  it("XLSX із преамбулою зберігає напрям операцій і номери пропущених рядків", async () => {
    const xlsx = makeXlsx({
      sharedStrings: ["Виписка за серпень", "What", "Date", "Debit", "Credit"],
      rows: [
        [{ kind: "shared", index: 0 }],
        [
          { kind: "shared", index: 1 },
          { kind: "shared", index: 2 },
          { kind: "shared", index: 3 },
          { kind: "shared", index: 4 },
        ],
        [
          { kind: "inline", text: "Кава" },
          { kind: "date", serial: 46250 },
          { kind: "number", value: 75.5 },
        ],
        [
          { kind: "inline", text: "Повернення" },
          { kind: "date", serial: 46251 },
          { kind: "empty" },
          { kind: "number", value: 12.34 },
        ],
        [{ kind: "inline", text: "Примітка без дати" }],
        [],
      ],
    });

    const body = await preview({
      file_base64: xlsx.toString("base64"),
      mapping: {
        dateCol: "Date",
        descriptionCol: "What",
        amountCol: "Debit",
        creditCol: "Credit",
      },
    });

    expect(body.profile).toBe("custom");
    expect(body.rows).toEqual([
      expect.objectContaining({
        date: "2026-08-16",
        amountKopiykas: 7550,
        direction: "expense",
        description: "Кава",
      }),
      expect.objectContaining({
        date: "2026-08-17",
        amountKopiykas: 1234,
        direction: "income",
        description: "Повернення",
      }),
    ]);
    expect(body.skipped).toEqual([
      { line: 5, reason: "unparsed_date" },
      { line: 6, reason: "empty" },
    ]);
  });

  it("Privat24 XLSX приймає рядки без необовʼязкових клітинок і пропускає USD", async () => {
    const headers = [
      "Дата",
      "Сума в валюті рахунку",
      "Опис операції",
      "Валюта рахунку",
      "Категорія",
    ];
    const xlsx = makeXlsx({
      sharedStrings: headers,
      rows: [
        headers.map((_, index) => ({ kind: "shared", index })),
        [
          { kind: "date", serial: 46250 },
          { kind: "number", value: -75.5 },
          { kind: "inline", text: "АТБ" },
        ],
        [
          { kind: "date", serial: 46251 },
          { kind: "number", value: 25 },
        ],
        [
          { kind: "date", serial: 46252 },
          { kind: "number", value: -9.99 },
          { kind: "inline", text: "Покупка" },
          { kind: "inline", text: "USD" },
        ],
      ],
    });

    const body = await preview({ file_base64: xlsx.toString("base64") });

    expect(body.profile).toBe("privat24");
    expect(body.rows).toEqual([
      {
        date: "2026-08-16",
        amountKopiykas: 7550,
        direction: "expense",
        description: "АТБ",
        categoryHint: "food",
        occurrenceIndex: 0,
      },
      {
        date: "2026-08-17",
        amountKopiykas: 2500,
        direction: "income",
        description: "",
        occurrenceIndex: 0,
      },
    ]);
    expect(body.skipped).toEqual([{ line: 4, reason: "not_uah" }]);
  });
});

describe("statementPreview: межі файлу", () => {
  it("повідомляє про обірване кодування завантаженої виписки", async () => {
    const encoded = Buffer.from(
      "Date,Amount,Description\n2026-08-16,-75.50,Shop",
    ).toString("base64");

    await expect(
      preview({ file_base64: encoded.slice(0, -1) }),
    ).rejects.toMatchObject({
      status: 400,
      message: "Не вдалося прочитати файл.",
    });
  });

  it("порожній аркуш XLSX не вигадує заголовків і операцій", async () => {
    const xlsx = makeXlsx({ sharedStrings: [], rows: [] });

    await expect(
      preview({ file_base64: xlsx.toString("base64") }),
    ).resolves.toEqual({
      profile: null,
      needsMapping: true,
      headers: [],
      sampleRows: [],
      rows: [],
      skipped: [],
    });
  });

  it("просить розбити XLSX, у якому на одну операцію більше за ліміт", async () => {
    const dataRowCount = STATEMENT_MAX_DATA_ROWS + 1;
    const xlsx = makeXlsx({
      sharedStrings: ["Date", "Amount", "Description", "Shop"],
      rows: [
        [0, 1, 2].map((index) => ({ kind: "shared", index })),
        ...Array.from({ length: dataRowCount }, () => [
          { kind: "date", serial: 46250 } as const,
          { kind: "number", value: -75.5 } as const,
          { kind: "shared", index: 3 } as const,
        ]),
      ],
    });

    await expect(
      preview({ file_base64: xlsx.toString("base64") }),
    ).rejects.toMatchObject({
      status: 400,
      message: `Виписка завелика: ${dataRowCount} рядків (максимум ${STATEMENT_MAX_DATA_ROWS}). Розбий файл на менші періоди.`,
    });
  });
});
