import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const { consumeMock, refundMock, limitMock, usageMock } = vi.hoisted(() => ({
  consumeMock: vi.fn(),
  refundMock: vi.fn(),
  limitMock: vi.fn(),
  usageMock: vi.fn(),
}));

vi.mock("../chat/aiQuota.js", () => ({
  consumeQuota: consumeMock,
  refundConsumed: refundMock,
  userWeeklyLimit: limitMock,
  isAiQuotaDisabled: () => false,
  isFounderUser: (id: string) => id === "founder",
  subjectForUser: (id: string) => `u:${id}`,
}));
vi.mock("../chat/aiQuotaWeekly.js", async (orig) => ({
  ...(await orig<typeof import("../chat/aiQuotaWeekly.js")>()),
  getWeeklyUsage: usageMock,
}));
vi.mock("../../obs/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { env } from "../../env.js";
import {
  chargeAttachmentsQuota,
  meterForKind,
  precheckAttachmentsQuota,
  refundAttachmentsPrecheck,
} from "./quota.js";

const mutableEnv = env as unknown as Record<string, unknown>;
const savedDbUrl = mutableEnv["DATABASE_URL"];
afterAll(() => {
  mutableEnv["DATABASE_URL"] = savedDbUrl;
});

beforeEach(() => {
  vi.clearAllMocks();
  mutableEnv["DATABASE_URL"] = "postgres://test";
  limitMock.mockResolvedValue(5);
  usageMock.mockResolvedValue({
    ai: 0,
    photo: 0,
    "finyk-vision": 0,
    attachments: 0,
  });
  consumeMock.mockResolvedValue({ ok: true, remaining: 1, limit: 5 });
});

describe("meterForKind", () => {
  it("чек → сканы Фініка, їжа → фото, решта → вкладення", () => {
    expect(meterForKind("receipt")).toBe("finyk-vision");
    expect(meterForKind("meal")).toBe("photo");
    for (const k of ["workout", "training_plan", "meal_plan", "other"] as const)
      expect(meterForKind(k)).toBe("attachments");
  });
});

describe("precheckAttachmentsQuota", () => {
  it("Free з вичерпаними всіма трьома відрами → 429 AI_ATTACHMENTS_QUOTA", async () => {
    usageMock.mockResolvedValue({
      ai: 0,
      photo: 3,
      "finyk-vision": 5,
      attachments: 5,
    });
    const r = await precheckAttachmentsQuota("u1");
    expect(r).toMatchObject({
      ok: false,
      status: 429,
      body: { code: "AI_ATTACHMENTS_QUOTA" },
    });
    expect(consumeMock).not.toHaveBeenCalled();
  });

  it("Free, лишилось лише фото → проходить і списує виклик з тижневої стелі", async () => {
    usageMock.mockResolvedValue({
      ai: 0,
      photo: 2,
      "finyk-vision": 5,
      attachments: 5,
    });
    const r = await precheckAttachmentsQuota("u1");
    expect(r).toMatchObject({
      ok: true,
      plan: {
        mode: "free",
        userId: "u1",
        ticket: { bucket: "week:attachments-calls" },
      },
    });
    // Стеля викликів = сума трьох відер Free (3 + 5 + 5).
    expect(consumeMock).toHaveBeenCalledWith(
      expect.objectContaining({ bucket: "week:attachments-calls", limit: 13 }),
    );
    if (r.ok) await refundAttachmentsPrecheck(r.plan);
    expect(refundMock).toHaveBeenCalledTimes(1);
  });

  it("Free з вичерпаною стелею викликів → 429, хоч відро ще є", async () => {
    consumeMock.mockResolvedValue({ ok: false, remaining: 0, limit: 13 });
    expect(await precheckAttachmentsQuota("u1")).toMatchObject({
      ok: false,
      status: 429,
      body: { code: "AI_ATTACHMENTS_QUOTA" },
    });
  });

  it("таблиця (only=attachments) не проходить на чужому відрі", async () => {
    usageMock.mockResolvedValue({
      ai: 0,
      photo: 0,
      "finyk-vision": 0,
      attachments: 5,
    });
    expect(await precheckAttachmentsQuota("u1", "attachments")).toMatchObject({
      ok: false,
      status: 429,
    });
    expect(consumeMock).not.toHaveBeenCalled();
  });

  it("Pro списує денне відро 60/добу і повертає тікет", async () => {
    limitMock.mockResolvedValue(null);
    const r = await precheckAttachmentsQuota("u1");
    expect(consumeMock).toHaveBeenCalledWith(
      expect.objectContaining({ bucket: "day:attachments", limit: 60 }),
    );
    expect(r).toMatchObject({ ok: true, plan: { mode: "pro" } });
    if (r.ok) await refundAttachmentsPrecheck(r.plan);
    expect(refundMock).toHaveBeenCalledTimes(1);
  });

  it("Pro понад 60 за добу → 429 AI_ATTACHMENTS_DAILY_QUOTA", async () => {
    limitMock.mockResolvedValue(null);
    consumeMock.mockResolvedValue({ ok: false, remaining: 0, limit: 60 });
    expect(await precheckAttachmentsQuota("u1")).toMatchObject({
      ok: false,
      status: 429,
      body: { code: "AI_ATTACHMENTS_DAILY_QUOTA" },
    });
  });

  it("засновник без обліку", async () => {
    expect(await precheckAttachmentsQuota("founder")).toEqual({
      ok: true,
      plan: { mode: "unlimited" },
    });
    expect(usageMock).not.toHaveBeenCalled();
  });
});

describe("chargeAttachmentsQuota", () => {
  it("Free: по 1 з відра кожного типу, вичерпане відро повертається відмовленим", async () => {
    consumeMock.mockImplementation(async ({ bucket }: { bucket: string }) =>
      bucket === "week:finyk-vision"
        ? { ok: false, remaining: 0, limit: 5 }
        : { ok: true, remaining: 1, limit: 5 },
    );
    const denied = await chargeAttachmentsQuota(
      { mode: "free", userId: "u1" },
      new Set(["attachments", "finyk-vision"] as const),
    );
    expect(consumeMock.mock.calls.map((c) => c[0].bucket).sort()).toEqual([
      "week:attachments",
      "week:finyk-vision",
    ]);
    expect(consumeMock.mock.calls.every((c) => c[0].cost === 1)).toBe(true);
    expect([...denied]).toEqual(["finyk-vision"]);
  });

  it("Pro нічого не списує після виклику", async () => {
    const denied = await chargeAttachmentsQuota(
      {
        mode: "pro",
        ticket: { subject: "u:u1", day: "d", bucket: "b", cost: 1 },
      },
      new Set(["attachments"] as const),
    );
    expect(denied.size).toBe(0);
    expect(consumeMock).not.toHaveBeenCalled();
  });
});
