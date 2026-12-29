/** Status: Active */
import type { Request, Response } from "express";
import { expect, it, vi } from "vitest";
import { saveContributionHandler } from "./contributions.js";

const { queryMock, invalidateBarcodeCacheMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  invalidateBarcodeCacheMock: vi.fn(),
}));

vi.mock("../../db.js", () => ({ query: queryMock }));
vi.mock("./barcode.js", () => ({
  invalidateBarcodeCache: invalidateBarcodeCacheMock,
}));

it("відхиляє етикетку з несумісними калоріями до запису в спільну базу", async () => {
  const req = {
    user: { id: "u1" },
    params: { barcode: "4820000000000" },
    body: {
      name: "Йогурт натуральний",
      brand: null,
      kcal_100g: 38,
      protein_100g: 12,
      fat_100g: 10,
      carbs_100g: 16,
    },
  } as unknown as Request;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };

  await expect(
    saveContributionHandler(req, res as unknown as Response),
  ).rejects.toMatchObject({
    status: 422,
    code: "CONTRIBUTION_ATWATER",
  });
  expect(queryMock).not.toHaveBeenCalled();
  expect(invalidateBarcodeCacheMock).not.toHaveBeenCalled();
  expect(res.status).not.toHaveBeenCalled();
  expect(res.json).not.toHaveBeenCalled();
});
