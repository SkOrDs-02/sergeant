import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { makeXlsx } from "@sergeant/tabular-import/__fixtures__/makeXlsx";

const { textMock, precheckMock, chargeMock } = vi.hoisted(() => ({
  textMock: vi.fn(),
  precheckMock: vi.fn(),
  chargeMock: vi.fn(),
}));

vi.mock("../../env.js", () => ({
  env: {
    LLM_ATTACHMENTS_PROVIDER: "stub",
    OPENROUTER_API_KEY: "",
    ANTHROPIC_API_KEY: "",
  },
}));
vi.mock("./visionClient.js", () => ({
  callAttachmentsText: textMock,
  attachmentsViaOpenRouter: () => false,
}));
vi.mock("../../lib/counterpartyNames.js", () => ({
  getCounterpartyNames: async () => ["Петренко Іван"],
}));
vi.mock("./quota.js", async (orig) => ({
  ...(await orig<typeof import("./quota.js")>()),
  precheckAttachmentsQuota: precheckMock,
  chargeAttachmentsQuota: chargeMock,
  refundAttachmentsPrecheck: vi.fn(),
}));

import table from "./table.js";
import { normalizeTableMapping } from "./tableMapping.js";

const STRONG = [
  "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE",
  "2026-12-01 18:00:00,Вечір,1h 5m,Bench Press (Barbell),1,60,10,0,0,,,",
  "2026-12-01 18:00:00,Вечір,1h 5m,Bench Press (Barbell),2,70,8,0,0,,,8",
].join("\n");

const GENERIC = [
  "Дата;Вправа;Вага, кг;Повтори",
  "01.12.2026;Жим лежачи;60;10",
  "01.12.2026;Жим лежачи;70;8",
].join("\n");

function makeRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    locals: {},
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    on() {
      return this;
    },
  };
  return res as typeof res & Response;
}

const req = (bytes: Buffer | string, format = "csv"): Request =>
  ({
    user: { id: "u1" },
    body: {
      format,
      data_base64: Buffer.from(bytes).toString("base64"),
    },
  }) as unknown as Request;

beforeEach(() => {
  vi.clearAllMocks();
  precheckMock.mockResolvedValue({ ok: true, plan: { mode: "free" } });
  chargeMock.mockResolvedValue(new Set());
  textMock.mockResolvedValue({
    model: "m",
    text: JSON.stringify({
      isWorkoutLog: true,
      columns: { date: 0, exercise: 1, weight: 2, reps: 3 },
      weightUnit: "kg",
      distanceUnit: "m",
      dateOrder: "dmy",
      durationUnit: "min",
    }),
  });
});

describe("POST /api/chat/attachments/table", () => {
  it("експорт Strong: мапа за шапкою, без моделі й без квоти", async () => {
    const res = makeRes();
    await table(req(STRONG), res);
    expect(res.statusCode).toBe(200);
    const body = res.body as {
      source: string;
      rows: string[][];
      mapping: { columns: Record<string, number | null> };
    };
    expect(body.source).toBe("strong");
    expect(body.rows).toHaveLength(2);
    expect(body.mapping.columns).toMatchObject({
      date: 0,
      exercise: 3,
      setOrder: 4,
      rpe: 11,
    });
    expect(textMock).not.toHaveBeenCalled();
    expect(precheckMock).not.toHaveBeenCalled();
  });

  it("інша таблиця: модель бачить шапку й рядки, квота списується", async () => {
    const res = makeRes();
    await table(req(GENERIC), res);
    expect(res.statusCode).toBe(200);
    expect((res.body as { source: string }).source).toBe("mapped");
    const prompt = textMock.mock.calls[0]![0].prompt as string;
    expect(prompt).toContain('0: "Дата"');
    expect(prompt).toContain("Жим лежачи");
    expect(chargeMock).toHaveBeenCalledWith(
      { mode: "free" },
      new Set(["attachments"]),
    );
  });

  it("виписка замість журналу: модель бачить зразок замаскованим, клієнт сирим", async () => {
    const statement = [
      "Дата;Опис;Рахунок;Телефон;Пошта",
      "01.12.2026;Від: Петренко Іван;UA213223130000026007233566001;+380671234567;ivan@example.com",
      "02.12.2026;Сільпо;4111 1111 1111 1111;;",
    ].join("\n");
    const res = makeRes();
    await table(req(statement), res);
    const prompt = textMock.mock.calls[0]![0].prompt as string;
    for (const raw of [
      "Петренко Іван",
      "UA213223130000026007233566001",
      "+380671234567",
      "ivan@example.com",
      "4111 1111 1111 1111",
    ]) {
      expect(prompt).not.toContain(raw);
    }
    expect(prompt).toContain("[iban]");
    expect(prompt).toContain("[особа]");
    // Назва крамниці й шапка лишаються: без них модель не відрізнить виписку.
    expect(prompt).toContain("Сільпо");
    expect(prompt).toContain('1: "Опис"');
    expect((res.body as { rows: string[][] }).rows[0]![1]).toBe(
      "Від: Петренко Іван",
    );
  });

  it("табуляція всередині клітинки не ховає телефон і рахунок від маски", async () => {
    const statement = [
      "Дата;Опис;Телефон;Рахунок",
      '01.12.2026;Anna;"+48\t601\t234\t567";"PL61\t1090\t1014\t0000\t0712\t1981\t2874"',
      "02.12.2026;Сільпо;;",
    ].join("\n");
    const res = makeRes();
    await table(req(statement), res);
    const prompt = textMock.mock.calls[0]![0].prompt as string;
    expect(prompt).toContain("[phone]");
    expect(prompt).toContain("[iban]");
    expect(prompt).not.toContain("601");
    expect(prompt).not.toContain("1090");
  });

  it("XLSX читається тим самим шляхом", async () => {
    const xlsx = makeXlsx({
      sharedStrings: ["Date", "Exercise", "Weight", "Reps", "Squat"],
      rows: [
        [0, 1, 2, 3].map((index) => ({ kind: "shared" as const, index })),
        [
          { kind: "date", serial: 46357 },
          { kind: "shared", index: 4 },
          { kind: "number", value: 100 },
          { kind: "number", value: 5 },
        ],
      ],
    });
    const res = makeRes();
    await table(req(xlsx, "xlsx"), res);
    expect(res.statusCode).toBe(200);
    const rows = (res.body as { rows: string[][] }).rows;
    expect(rows[0]).toEqual(["2026-12-01", "Squat", "100", "5"]);
  });

  it("не журнал тренувань: 422, виклик зараховано", async () => {
    textMock.mockResolvedValue({
      model: "m",
      text: JSON.stringify({ isWorkoutLog: false }),
    });
    await expect(table(req(GENERIC), makeRes())).rejects.toMatchObject({
      status: 422,
      code: "TABLE_NOT_WORKOUTS",
    });
    expect(chargeMock).toHaveBeenCalled();
  });

  it("не-JSON від моделі: 502 без списання", async () => {
    textMock.mockResolvedValue({ model: "m", text: "не знаю" });
    await expect(table(req(GENERIC), makeRes())).rejects.toMatchObject({
      status: 502,
    });
    expect(chargeMock).not.toHaveBeenCalled();
  });

  it("вичерпане відро: 429", async () => {
    chargeMock.mockResolvedValue(new Set(["attachments"]));
    await expect(table(req(GENERIC), makeRes())).rejects.toMatchObject({
      status: 429,
      code: "AI_ATTACHMENTS_QUOTA",
    });
  });

  it("не base64 і не таблиця відхиляються до моделі", async () => {
    const bad = {
      user: { id: "u1" },
      body: { format: "csv", data_base64: "%%%%" },
    } as unknown as Request;
    await expect(table(bad, makeRes())).rejects.toMatchObject({
      code: "INVALID_BASE64",
    });
    await expect(
      table(req("лише один рядок"), makeRes()),
    ).rejects.toMatchObject({ code: "TABLE_EMPTY" });
    expect(textMock).not.toHaveBeenCalled();
  });

  it("XLSX зі спільним довгим рядком понад стелю символів: 413 до моделі", async () => {
    // Кожна клітинка вказує на той самий рядок: файл малий, сітка величезна.
    const xlsx = makeXlsx({
      sharedStrings: ["Date", "Exercise", "Note", "x".repeat(200)],
      rows: [
        [0, 1, 2].map((index) => ({ kind: "shared" as const, index })),
        ...Array.from({ length: 12_000 }, () =>
          Array.from({ length: 3 }, () => ({
            kind: "shared" as const,
            index: 3,
          })),
        ),
      ],
    });
    await expect(table(req(xlsx, "xlsx"), makeRes())).rejects.toMatchObject({
      code: "TABLE_TOO_MANY_ROWS",
    });
    expect(textMock).not.toHaveBeenCalled();
    expect(precheckMock).not.toHaveBeenCalled();
  });
});

describe("normalizeTableMapping", () => {
  it("індекс поза шапкою відкидається, без вправи мапи немає", () => {
    expect(
      normalizeTableMapping({ columns: { date: 0, exercise: 9 } }, 4),
    ).toBeNull();
    const m = normalizeTableMapping(
      { columns: { date: 0, exercise: 1, weight: 7 }, weightUnit: "pud" },
      4,
    );
    expect(m?.columns.weight).toBeNull();
    expect(m?.weightUnit).toBe("kg");
  });
});
