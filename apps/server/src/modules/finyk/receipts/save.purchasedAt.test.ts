/**
 * Дата чека: поза 1970..2100 відсікає спільна схема, а чек із майбутнього
 * (більше ніж на добу вперед) відхиляє сам сервер з кодом
 * `RECEIPT_DATE_IN_FUTURE`. Обидві перевірки спрацьовують ДО транзакції.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const mocks = vi.hoisted(() => ({ connect: vi.fn() }));

vi.mock("../../../db.js", () => ({
  default: { connect: mocks.connect },
}));

import saveReceiptHandler, { RECEIPT_DATE_IN_FUTURE_CODE } from "./save.js";
import { ValidationError } from "../../../obs/errors.js";

const NOW = new Date("2026-11-19T10:00:00.000Z");

function body(overrides: Record<string, unknown> = {}) {
  return {
    source: "dps",
    fiscalNum: "4000123456",
    store: "Сільпо",
    storeTaxId: null,
    purchasedAt: "2026-11-19T09:00:00.000Z",
    totalKopiykas: 3200,
    items: [
      {
        position: 1,
        name: "Хліб",
        qty: 1,
        priceKopiykas: 3200,
        sumKopiykas: 3200,
      },
    ],
    rawPayload: {},
    category: "food",
    ...overrides,
  };
}

function req(payload: unknown): Request {
  return { user: { id: "u1" }, body: payload } as unknown as Request;
}

const res = {} as Response;

async function run(overrides: Record<string, unknown>): Promise<unknown> {
  return saveReceiptHandler(req(body(overrides)), res).then(
    () => null,
    (e: unknown) => e,
  );
}

beforeEach(() => {
  mocks.connect.mockReset();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("saveReceiptHandler — межі purchasedAt", () => {
  it.each(["9999-12-31T10:00:00.000Z", "0001-01-01T10:00:00.000Z"])(
    "%s: 400 до звернення до бази",
    async (purchasedAt) => {
      const err = await run({ purchasedAt });
      expect(err).toBeInstanceOf(ValidationError);
      expect(err).toMatchObject({ status: 400 });
      expect(mocks.connect).not.toHaveBeenCalled();
    },
  );

  it("чек із майбутнього (+2 доби): 400 RECEIPT_DATE_IN_FUTURE без бази", async () => {
    const err = await run({ purchasedAt: "2026-11-21T10:00:00.000Z" });
    expect(err).toBeInstanceOf(ValidationError);
    expect(err).toMatchObject({
      status: 400,
      code: RECEIPT_DATE_IN_FUTURE_CODE,
    });
    expect(RECEIPT_DATE_IN_FUTURE_CODE).toBe("RECEIPT_DATE_IN_FUTURE");
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it("до доби вперед (запас на пояси й годинник пристрою) проходить до бази", async () => {
    const reached = new Error("reached-db");
    mocks.connect.mockRejectedValue(reached);
    await expect(
      saveReceiptHandler(
        req(body({ purchasedAt: "2026-11-20T09:00:00.000Z" })),
        res,
      ),
    ).rejects.toBe(reached);
  });

  it("звичайний чек із минулого проходить до бази", async () => {
    const reached = new Error("reached-db");
    mocks.connect.mockRejectedValue(reached);
    await expect(
      saveReceiptHandler(
        req(body({ purchasedAt: "2026-01-01T09:00:00.000Z" })),
        res,
      ),
    ).rejects.toBe(reached);
  });
});
