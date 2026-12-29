import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const { visionMock, precheckMock, chargeMock } = vi.hoisted(() => ({
  visionMock: vi.fn(),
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
  callAttachmentsVision: visionMock,
  callAttachmentsText: vi.fn().mockResolvedValue({ text: "{}", model: "m" }),
  attachmentsViaOpenRouter: () => false,
}));
vi.mock("./quota.js", async (orig) => ({
  ...(await orig<typeof import("./quota.js")>()),
  precheckAttachmentsQuota: precheckMock,
  chargeAttachmentsQuota: chargeMock,
  refundAttachmentsPrecheck: vi.fn(),
}));

import recognize from "./recognize.js";
import { validatePdfBase64 } from "./pdfFile.js";

function pdf(pages: number, padBytes = 0): string {
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`);
  let s = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n";
  s += `2 0 obj\n<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>\nendobj\n`;
  for (let i = 0; i < pages; i++) {
    s += `${3 + i} 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n`;
  }
  s += `% ${"x".repeat(padBytes)}\n%%EOF\n`;
  return Buffer.from(s, "latin1").toString("base64");
}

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
  };
  return res as typeof res & Response;
}

const req = (data: string): Request =>
  ({
    user: { id: "u1" },
    body: { files: [{ mime_type: "application/pdf", data_base64: data }] },
  }) as unknown as Request;

beforeEach(() => {
  vi.clearAllMocks();
  precheckMock.mockResolvedValue({ ok: true, plan: { mode: "free" } });
  chargeMock.mockResolvedValue(new Set());
  visionMock.mockResolvedValue({
    text: JSON.stringify({
      records: [
        {
          kind: "training_plan",
          sourceApp: null,
          files: [0],
          confidence: 0.9,
          data: { title: "План", days: [] },
        },
      ],
    }),
    model: "m",
  });
});

describe("PDF у вкладеннях", () => {
  it("PDF на 11 сторінок: 400 без квоти й моделі", async () => {
    await expect(recognize(req(pdf(11)), makeRes())).rejects.toMatchObject({
      status: 400,
      code: "PDF_TOO_MANY_PAGES",
    });
    expect(precheckMock).not.toHaveBeenCalled();
    expect(visionMock).not.toHaveBeenCalled();
  });

  it("PDF понад 5 МБ: 413 без моделі", async () => {
    const v = await validatePdfBase64(pdf(2, 5 * 1024 * 1024));
    expect(v).toMatchObject({ ok: false, status: 413, code: "TOO_LARGE" });
  });

  it("не PDF під типом PDF: 415", async () => {
    await expect(
      recognize(
        req(Buffer.from("x".repeat(200)).toString("base64")),
        makeRes(),
      ),
    ).rejects.toMatchObject({ status: 415, code: "MAGIC_MISMATCH" });
    expect(visionMock).not.toHaveBeenCalled();
  });

  it("сторінок не порахувати: 400", async () => {
    await expect(
      recognize(
        req(Buffer.from(`%PDF-1.7\n${"y".repeat(200)}`).toString("base64")),
        makeRes(),
      ),
    ).rejects.toMatchObject({ status: 400, code: "PDF_UNREADABLE" });
  });

  it("PDF до 10 сторінок іде моделі документом", async () => {
    const res = makeRes();
    await recognize(req(pdf(3)), res);
    expect(res.statusCode).toBe(200);
    expect(visionMock.mock.calls[0]![0].images[0]).toMatchObject({
      mediaType: "application/pdf",
    });
  });
});
