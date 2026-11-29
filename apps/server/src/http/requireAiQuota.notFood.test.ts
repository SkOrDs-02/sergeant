import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assertAiQuota: vi.fn(),
  tryConsume: vi.fn(),
  tryConsumeBad: vi.fn(),
}));

vi.mock("../modules/chat/aiQuota.js", () => ({
  assertAiQuota: mocks.assertAiQuota,
}));
vi.mock("./badOutputRefundCap.js", () => ({
  tryConsumeNotFoodRefund: mocks.tryConsume,
  tryConsumeBadOutputRefund: mocks.tryConsumeBad,
}));

import { requireAiQuota } from "./requireAiQuota.js";

function makeApp(refund: () => Promise<void>) {
  mocks.assertAiQuota.mockImplementation(async (req) => {
    (req as { aiQuotaRefund?: () => Promise<void> }).aiQuotaRefund = refund;
    return true;
  });
  const app = express();
  app.use((req, _res, next) => {
    (req as { user?: { id: string } }).user = { id: "u1" };
    next();
  });
  app.use(requireAiQuota("photo"));
  app.get("/not-food", (_req, res) => {
    res.locals["aiNotFoodRefund"] = true;
    res.status(200).json({ result: { isFood: false } });
  });
  app.get("/food", (_req, res) => {
    res.status(200).json({ result: { isFood: true } });
  });
  return app;
}

describe("requireAiQuota: «не їжа» повертає квоту (D5)", () => {
  beforeEach(() => {
    mocks.assertAiQuota.mockReset();
    mocks.tryConsume.mockReset();
    mocks.tryConsumeBad.mockReset();
  });

  it("200 з aiNotFoodRefund повертає квоту в межах денної стелі", async () => {
    mocks.tryConsume.mockResolvedValue(true);
    const refund = vi.fn(async () => {});
    const app = makeApp(refund);
    await request(app).get("/food");
    await request(app).get("/not-food");
    await vi.waitFor(() => expect(refund).toHaveBeenCalledTimes(1));
    expect(mocks.tryConsume).toHaveBeenCalledTimes(1);
    // Спільна стеля `AI_BAD_OUTPUT` не зачіпається.
    expect(mocks.tryConsumeBad).not.toHaveBeenCalled();
  });

  it("стеля вичерпана: квота не повертається", async () => {
    mocks.tryConsume.mockResolvedValue(false);
    const refund = vi.fn(async () => {});
    const app = makeApp(refund);
    await request(app).get("/not-food");
    await vi.waitFor(() => expect(mocks.tryConsume).toHaveBeenCalled());
    expect(refund).not.toHaveBeenCalled();
  });
});
