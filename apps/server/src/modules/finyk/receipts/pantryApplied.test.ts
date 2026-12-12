import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import type { Mock } from "vitest";

vi.mock("../../../db.js", () => ({ default: { query: vi.fn() } }));

import pool from "../../../db.js";
import markReceiptPantryAppliedHandler from "./pantryApplied.js";

const queryMock = (pool as unknown as { query: Mock }).query;

interface TestRes {
  statusCode: number;
  body: unknown;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
}

function makeRes(): TestRes & Response {
  const res: TestRes = {
    statusCode: 200,
    body: undefined,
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

function makeReq(id: string, userId = "u1"): Request {
  return { user: { id: userId }, params: { id } } as unknown as Request;
}

beforeEach(() => {
  queryMock.mockReset();
});

describe("markReceiptPantryAppliedHandler", () => {
  it("400 на некоректний id, без запиту в базу", async () => {
    for (const bad of ["abc", "0", "-3", "1.5"]) {
      await expect(
        markReceiptPantryAppliedHandler(makeReq(bad), makeRes()),
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("404, коли чека немає або він чужий", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await expect(
      markReceiptPantryAppliedHandler(makeReq("9"), makeRes()),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("скоупить запит по id і user_id із сесії та не перезаписує першу позначку", async () => {
    queryMock.mockResolvedValue({
      rows: [
        {
          pantry_applied_at: new Date("2026-12-05T10:00:00.000Z"),
          already_applied: false,
        },
      ],
    });
    const res = makeRes();
    await markReceiptPantryAppliedHandler(makeReq("7", "session-user"), res);

    const [sql, params] = queryMock.mock.calls[0] ?? [];
    expect(params).toEqual([7, "session-user"]);
    expect(String(sql)).toMatch(/WHERE id = \$1 AND user_id = \$2/);
    expect(String(sql)).toMatch(/COALESCE\(prev\.pantry_applied_at, NOW\(\)\)/);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      pantryAppliedAt: "2026-12-05T10:00:00.000Z",
      alreadyApplied: false,
    });
  });

  it("повторний виклик: alreadyApplied true і той самий момент", async () => {
    queryMock.mockResolvedValue({
      rows: [
        {
          pantry_applied_at: "2026-12-05T10:00:00.000Z",
          already_applied: true,
        },
      ],
    });
    const res = makeRes();
    await markReceiptPantryAppliedHandler(makeReq("7"), res);
    expect(res.body).toEqual({
      pantryAppliedAt: "2026-12-05T10:00:00.000Z",
      alreadyApplied: true,
    });
  });
});
