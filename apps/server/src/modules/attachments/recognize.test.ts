import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const {
  visionMock,
  matchMock,
  precheckMock,
  chargeMock,
  refundMock,
  logInfo,
  logWarn,
} = vi.hoisted(() => ({
  visionMock: vi.fn(),
  matchMock: vi.fn(),
  precheckMock: vi.fn(),
  chargeMock: vi.fn(),
  refundMock: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("../../env.js", () => ({
  env: {
    LLM_ATTACHMENTS_PROVIDER: "stub",
    OPENROUTER_API_KEY: "",
    ANTHROPIC_API_KEY: "",
  },
}));
vi.mock("./visionClient.js", () => ({
  callAttachmentsVision: visionMock,
  callAttachmentsText: matchMock,
  attachmentsViaOpenRouter: () => false,
}));
vi.mock("./quota.js", async (orig) => ({
  ...(await orig<typeof import("./quota.js")>()),
  precheckAttachmentsQuota: precheckMock,
  chargeAttachmentsQuota: chargeMock,
  refundAttachmentsPrecheck: refundMock,
}));
vi.mock("../../obs/logger.js", () => ({
  logger: { info: logInfo, warn: logWarn, error: vi.fn(), debug: vi.fn() },
}));

import { env } from "../../env.js";
import recognize, { attachmentsEnabled } from "./recognize.js";

const PNG_HEADER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
function png(bytes = 200): string {
  return Buffer.concat([
    PNG_HEADER,
    Buffer.alloc(Math.max(0, bytes - PNG_HEADER.length)),
  ]).toString("base64");
}
const PNG = png();

interface TestRes {
  statusCode: number;
  body: unknown;
  locals: Record<string, unknown>;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
}

function makeRes(): TestRes & Response {
  const res: TestRes = {
    statusCode: 200,
    body: undefined,
    locals: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res as TestRes & Response;
}

const req = (body: unknown): Request =>
  ({ user: { id: "u1" }, body }) as unknown as Request;

const file = (data = PNG) => ({ mime_type: "image/png", data_base64: data });

const WORKOUT = {
  kind: "workout",
  sourceApp: "GymUp",
  files: [0, 1],
  confidence: 0.9,
  data: {
    date: "2026-11-30",
    durationSec: 3497,
    unit: "kg",
    exercises: [
      {
        nameSource: "Жим штанги лежа",
        sets: [
          { weight: 20, reps: 12, setType: "warmup", rpe: null, file: 0 },
          { weight: 30, reps: 10, rpe: 7 },
          { weight: 30, reps: 10, rpe: 9 },
          { weight: 20, reps: 10 },
        ],
        shownTotals: { tonnage: 1040, reps: 42, sets: 4 },
      },
    ],
    shownTotals: { tonnage: 6600, reps: null, sets: null },
  },
};

const RECEIPT = {
  kind: "receipt",
  sourceApp: null,
  files: [2],
  confidence: 0.8,
  data: {
    store: "АТБ",
    date: "2026-12-01",
    time: "10:00",
    total_kopiykas: 300,
    items_complete: true,
    items: [
      { name: "Хліб", qty: 1, price_kopiykas: 100, sum_kopiykas: 100 },
      { name: "Молоко", qty: 1, price_kopiykas: 150, sum_kopiykas: 150 },
    ],
    confidence: 0.8,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  precheckMock.mockResolvedValue({
    ok: true,
    plan: { mode: "free", userId: "u1" },
  });
  chargeMock.mockResolvedValue(new Set());
  matchMock.mockResolvedValue({
    text: JSON.stringify({
      matches: [
        { i: 0, catalogId: "bench_press_barbell", matchConfidence: 0.95 },
      ],
    }),
    model: "m",
  });
  visionMock.mockResolvedValue({
    text: JSON.stringify({ records: [WORKOUT, RECEIPT] }),
    model: "google/gemini-3.1-flash-lite",
  });
});

/** Запис відповіді для перевірок без звуження union-у за `kind`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- довільна глибина data в асертах
type LooseRecord = any;

describe("recognize", () => {
  it("тренування + чек: записи з перевірками, списання по відру кожного типу", async () => {
    const res = makeRes();
    await recognize(
      req({ files: [file(), file(), file()], today: "2026-12-12" }),
      res,
    );
    expect(res.statusCode).toBe(200);
    const { records } = res.body as { records: LooseRecord[] };
    expect(records.map((r) => r.kind)).toEqual(["workout", "receipt"]);
    expect([...chargeMock.mock.calls[0]![1]].sort()).toEqual([
      "attachments",
      "finyk-vision",
    ]);
    const w = records[0]!;
    expect(w.status).toBe("ok");
    expect(w.data.exercises[0].sets[0].setType).toBe("warmup");
    // Тоннаж вправи 1040 збігся (з розминкою), загальні 6600 ні.
    expect(w.checks).toContainEqual(
      expect.objectContaining({
        code: "exercise_tonnage",
        ok: true,
        expected: 1040,
      }),
    );
    expect(w.checks).toContainEqual(
      expect.objectContaining({ code: "total_tonnage", ok: false }),
    );
    expect(records[1]!.data).toMatchObject({
      totalKnown: true,
      itemsComplete: true,
      items: [{ sumKnown: true }, { sumKnown: true }],
    });
    // Сума позицій 250 проти підсумку 300.
    expect(records[1]!.checks).toEqual([
      expect.objectContaining({
        code: "receipt_items_sum",
        ok: false,
        actual: 250,
      }),
    ]);
  });

  it.each([
    { items_complete: false },
    { items_complete: undefined },
    { total_kopiykas: 300.7 },
    { items: [{ name: "Молоко", sum_kopiykas: null }] },
  ])("пропускає звірку неповного чека %j", async (patch) => {
    const receipt = { ...RECEIPT, data: { ...RECEIPT.data, ...patch } };
    visionMock.mockResolvedValue({
      text: JSON.stringify({ records: [receipt] }),
      model: "m",
    });
    const res = makeRes();
    await recognize(req({ files: [file(), file(), file()] }), res);
    const { records } = res.body as { records: LooseRecord[] };
    expect(records[0]).toMatchObject({
      kind: "receipt",
      status: "ok",
      checks: [],
    });
  });

  it("відро типу вичерпане: запис без даних і з кодом свого відра", async () => {
    chargeMock.mockResolvedValue(new Set(["finyk-vision"]));
    const res = makeRes();
    await recognize(req({ files: [file(), file(), file()] }), res);
    const { records } = res.body as { records: LooseRecord[] };
    expect(records[0]!.status).toBe("ok");
    expect(records[1]).toMatchObject({
      kind: "receipt",
      status: "quota_exceeded",
      quotaCode: "AI_FINYK_VISION_QUOTA",
      data: null,
    });
  });

  it("вправи зіставляє окремий виклик з назвами з файлу", async () => {
    const res = makeRes();
    await recognize(req({ files: [file(), file(), file()] }), res);
    const { records } = res.body as { records: LooseRecord[] };
    expect(records[0]!.data.exercises[0]).toMatchObject({
      catalogId: "bench_press_barbell",
      matchConfidence: 0.95,
    });
    expect(matchMock).toHaveBeenCalledTimes(1);
    expect(matchMock.mock.calls[0]![0].prompt).toBe('0: "Жим штанги лежа"');
  });

  it("план тренувань зіставляється, однакова назва питається раз", async () => {
    const exercise = { nameSource: "Bench Press", sets: 3 };
    visionMock.mockResolvedValue({
      text: JSON.stringify({
        records: [
          {
            kind: "training_plan",
            files: [0],
            data: {
              days: [
                { label: "A", exercises: [exercise] },
                { label: "B", exercises: [exercise] },
              ],
            },
          },
        ],
      }),
      model: "m",
    });
    const res = makeRes();
    await recognize(req({ files: [file()] }), res);
    const { records } = res.body as { records: LooseRecord[] };
    expect(
      records[0]!.data.days.map((d: LooseRecord) => d.exercises[0].catalogId),
    ).toEqual(["bench_press_barbell", "bench_press_barbell"]);
    expect(matchMock.mock.calls[0]![0].prompt).toBe('0: "Bench Press"');
  });

  it("чек без тренування і тренування з вичерпаним відром не коштують другого виклику", async () => {
    visionMock.mockResolvedValue({
      text: JSON.stringify({ records: [RECEIPT] }),
      model: "m",
    });
    await recognize(req({ files: [file(), file(), file()] }), makeRes());
    visionMock.mockResolvedValue({
      text: JSON.stringify({ records: [WORKOUT] }),
      model: "m",
    });
    chargeMock.mockResolvedValue(new Set(["attachments"]));
    await recognize(req({ files: [file(), file()] }), makeRes());
    expect(matchMock).not.toHaveBeenCalled();
  });

  it("збій зіставлення не губить розпізнані підходи", async () => {
    matchMock.mockRejectedValue(new Error("upstream"));
    const res = makeRes();
    await recognize(req({ files: [file(), file(), file()] }), res);
    expect(res.statusCode).toBe(200);
    const { records } = res.body as { records: LooseRecord[] };
    expect(records[0]!.data.exercises[0]).toMatchObject({
      catalogId: null,
      matchConfidence: 0,
    });
    expect(records[0]!.data.exercises[0].sets).toHaveLength(4);
  });

  it("передперевірка квоти 429: модель не викликається", async () => {
    precheckMock.mockResolvedValue({
      ok: false,
      status: 429,
      body: { error: "x", code: "AI_ATTACHMENTS_QUOTA" },
    });
    await expect(
      recognize(req({ files: [file()] }), makeRes()),
    ).rejects.toMatchObject({ status: 429, code: "AI_ATTACHMENTS_QUOTA" });
    expect(visionMock).not.toHaveBeenCalled();
  });

  it("невалідний JSON моделі: 502, квота не списується, тікет повертається", async () => {
    visionMock.mockResolvedValue({ text: "не json", model: "m" });
    const res = makeRes();
    await expect(
      recognize(req({ files: [file()] }), res),
    ).rejects.toMatchObject({
      status: 502,
      code: "AI_BAD_OUTPUT",
    });
    expect(chargeMock).not.toHaveBeenCalled();
    expect(refundMock).toHaveBeenCalledTimes(1);
  });

  it("збій моделі: тікет повертається, помилка летить далі", async () => {
    visionMock.mockRejectedValue(new Error("upstream"));
    await expect(
      recognize(req({ files: [file()] }), makeRes()),
    ).rejects.toThrow("upstream");
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(chargeMock).not.toHaveBeenCalled();
  });

  it("11 файлів: 400 до моделі", async () => {
    await expect(
      recognize(
        req({ files: Array.from({ length: 11 }, () => file()) }),
        makeRes(),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(visionMock).not.toHaveBeenCalled();
  });

  it("пачка понад 20 МБ: 413 до моделі", async () => {
    const big = png(4_500_000);
    await expect(
      recognize(
        req({ files: Array.from({ length: 5 }, () => file(big)) }),
        makeRes(),
      ),
    ).rejects.toMatchObject({ status: 413, code: "BATCH_TOO_LARGE" });
    expect(precheckMock).not.toHaveBeenCalled();
    expect(visionMock).not.toHaveBeenCalled();
  });

  it("файл понад 5 МБ: 413 з індексом файлу", async () => {
    const res = makeRes();
    await recognize(req({ files: [file(), file(png(5_244_000))] }), res);
    expect(res.statusCode).toBe(413);
    expect(res.body).toMatchObject({ code: "TOO_LARGE", fileIndex: 1 });
  });

  it("не картинка під виглядом PNG: 415", async () => {
    const res = makeRes();
    await recognize(
      req({ files: [file(Buffer.from("x".repeat(200)).toString("base64"))] }),
      res,
    );
    expect(res.statusCode).toBe(415);
    expect(visionMock).not.toHaveBeenCalled();
  });

  it("порожня відповідь моделі: один запис «інше» на всі файли", async () => {
    visionMock.mockResolvedValue({ text: '{"records":[]}', model: "m" });
    const res = makeRes();
    await recognize(req({ files: [file(), file()] }), res);
    const { records } = res.body as { records: LooseRecord[] };
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ kind: "other", files: [0, 1] });
  });

  it("у логах немає ні base64, ні розпізнаного тексту (Hard Rule #21)", async () => {
    await recognize(req({ files: [file(), file(), file()] }), makeRes());
    const logged = JSON.stringify([
      ...logInfo.mock.calls,
      ...logWarn.mock.calls,
    ]);
    expect(logged).not.toContain(PNG.slice(0, 40));
    expect(logged).not.toContain("Жим");
    expect(logged).not.toContain("АТБ");
  });
});

describe("attachmentsEnabled", () => {
  it("за замовчуванням увімкнено, false/0/off вимикає", () => {
    const mutableEnv = env as unknown as Record<string, unknown>;
    const saved = mutableEnv["CHAT_ATTACHMENTS_ENABLED"];
    mutableEnv["CHAT_ATTACHMENTS_ENABLED"] = undefined;
    expect(attachmentsEnabled()).toBe(true);
    for (const v of ["false", "0", "OFF"]) {
      mutableEnv["CHAT_ATTACHMENTS_ENABLED"] = v;
      expect(attachmentsEnabled()).toBe(false);
    }
    mutableEnv["CHAT_ATTACHMENTS_ENABLED"] = saved;
  });
});
