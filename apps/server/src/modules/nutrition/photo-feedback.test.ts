import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const { recordCorrection } = vi.hoisted(() => ({
  recordCorrection: vi.fn(async () => true),
}));
vi.mock("./photoTrainingSamples.js", () => ({ recordCorrection }));

const { default: handler } = await import("./photo-feedback.js");

function makeRes() {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

const validBody = {
  image_sha256: "b".repeat(64),
  items: [
    {
      name: "Борщ",
      grams: 350,
      kcal: 180,
      protein_g: 7,
      fat_g: 8,
      carbs_g: 20,
    },
  ],
};

describe("POST /api/nutrition/photo-feedback", () => {
  beforeEach(() => recordCorrection.mockClear());

  it("пише версію людини і віддає { stored }", async () => {
    const res = makeRes();
    await handler(
      { body: validBody, user: { id: "u1" } } as unknown as Request,
      res as unknown as Response,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ stored: true });
    expect(recordCorrection).toHaveBeenCalledWith("u1", validBody);
  });

  it("stored=false - звичайна відповідь, коли пари немає", async () => {
    recordCorrection.mockResolvedValueOnce(false);
    const res = makeRes();
    await handler(
      { body: validBody, user: { id: "u1" } } as unknown as Request,
      res as unknown as Response,
    );
    expect(res.body).toEqual({ stored: false });
  });

  it("без сесії 401, без запису", async () => {
    await expect(
      handler(
        { body: validBody } as unknown as Request,
        makeRes() as unknown as Response,
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(recordCorrection).not.toHaveBeenCalled();
  });

  it("не hex-хеш і зайві поля відхиляються до запису", async () => {
    for (const body of [
      { ...validBody, image_sha256: "not-a-hash" },
      { ...validBody, items: [] },
      { ...validBody, user_id: "someone-else" },
    ]) {
      await expect(
        handler(
          { body, user: { id: "u1" } } as unknown as Request,
          makeRes() as unknown as Response,
        ),
      ).rejects.toThrow();
    }
    expect(recordCorrection).not.toHaveBeenCalled();
  });
});
