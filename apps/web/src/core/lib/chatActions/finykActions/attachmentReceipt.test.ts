import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReceiptDraft } from "@sergeant/api-client";

const h = vi.hoisted(() => ({
  cache: null as null | { manualExpenses: Array<{ id: string }> },
  saveReceipt: vi.fn(),
  write: vi.fn(),
  link: vi.fn(),
  bus: vi.fn(),
}));

vi.mock("@shared/api", () => ({
  apiClient: { finyk: { saveReceipt: h.saveReceipt } },
}));
vi.mock("./warmCache", () => ({
  FINYK_COLD_CACHE_MESSAGE: "cold",
  warmFinykCache: () => h.cache,
}));
vi.mock("./dualWriteBridge", () => ({ finykChatWrite: h.write }));
vi.mock("../../../../modules/finyk/lib/receiptLinks", () => ({
  writeReceiptLink: h.link,
}));
vi.mock("@shared/lib/modules/hubBus", () => ({ emitHubBus: h.bus }));

import { recordAttachmentReceipt } from "./attachmentReceipt";

const DRAFT = {
  source: "vision",
  fiscalNum: null,
  store: "АТБ",
  storeTaxId: null,
  purchasedAt: "2026-12-12T10:00:00+02:00",
  totalKopiykas: 12_350,
  items: [],
  confidence: 0.9,
  rawPayload: {},
} as unknown as ReceiptDraft;

function response(alreadyExists: boolean, txKind = "manual") {
  return {
    alreadyExists,
    receipt: {
      id: 7,
      store: "АТБ",
      purchasedAt: "2026-12-12T08:00:00.000Z",
      totalKopiykas: 12_350,
      link: { txKind, txRef: "m_receipt_7" },
    },
  };
}

beforeEach(() => {
  h.cache = { manualExpenses: [{ id: "m_old" }] };
  h.saveReceipt.mockReset();
  h.write.mockReset().mockResolvedValue(true);
  h.link.mockReset();
  h.bus.mockReset();
});

describe("recordAttachmentReceipt", () => {
  it("холодний кеш Фініка: на сервер не йде", async () => {
    h.cache = null;
    await expect(recordAttachmentReceipt(DRAFT, "food", "k")).rejects.toThrow(
      "cold",
    );
    expect(h.saveReceipt).not.toHaveBeenCalled();
  });

  it("зберігає чек із ключем спроби і пише витрату локально", async () => {
    h.saveReceipt.mockResolvedValue(response(false));
    const res = await recordAttachmentReceipt(DRAFT, "food", "key-1");
    expect(res).toEqual({ alreadyExists: false, receiptId: 7 });
    expect(h.saveReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ category: "food", clientScanId: "key-1" }),
    );
    expect(h.link).toHaveBeenCalledWith("m_receipt_7", 7);
    const [key, rows] = h.write.mock.calls[0]!;
    expect(key).toBe("finyk_manual_expenses_v1");
    expect(rows[0]).toEqual({
      id: "m_receipt_7",
      date: "2026-12-12",
      description: "АТБ",
      amount: 123.5,
      category: "food",
      kind: "expense",
    });
    expect(rows[1]).toEqual({ id: "m_old" });
    expect(h.bus).toHaveBeenCalledWith("receiptPantryOffer", {
      receipt: expect.objectContaining({ id: 7 }),
    });
  });

  it("фіскальний чек іде без ключа спроби", async () => {
    h.saveReceipt.mockResolvedValue(response(false));
    await recordAttachmentReceipt({ ...DRAFT, fiscalNum: "123" }, "food", "k");
    expect(h.saveReceipt.mock.calls[0]![0]).not.toHaveProperty("clientScanId");
  });

  it("повтор: локальна витрата вже є, вдруге не пишеться", async () => {
    h.cache = { manualExpenses: [{ id: "m_receipt_7" }] };
    h.saveReceipt.mockResolvedValue(response(true));
    const res = await recordAttachmentReceipt(DRAFT, "food", "k");
    expect(res.alreadyExists).toBe(true);
    expect(h.write).not.toHaveBeenCalled();
  });

  it("чек привʼязався до транзакції банку: локальної витрати немає", async () => {
    h.saveReceipt.mockResolvedValue(response(false, "mono"));
    await recordAttachmentReceipt(DRAFT, "food", "k");
    expect(h.link).toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });
});
