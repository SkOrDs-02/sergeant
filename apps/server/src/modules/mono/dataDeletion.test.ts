import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Request, Response } from "express";

const harness = vi.hoisted(() => ({
  client: { query: vi.fn(), release: vi.fn() },
  pool: { connect: vi.fn() },
  abortBackfill: vi.fn(),
  clearBackfillProgress: vi.fn(),
}));

vi.mock("../../db.js", () => ({ pool: harness.pool }));
vi.mock("../../obs/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("./backfillGuard.js", () => ({
  abortBackfill: harness.abortBackfill,
}));
vi.mock("./backfill.js", () => ({
  clearBackfillProgress: harness.clearBackfillProgress,
}));

import { deleteDataHandler } from "./dataDeletion.js";

function makeRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(c: number) {
      this.statusCode = c;
      return this;
    },
    json(p: unknown) {
      this.body = p;
      return this;
    },
  };
  return res as typeof res & Response;
}

const req = { user: { id: "user_1" } } as unknown as Request;

function sqlLog(): string[] {
  return harness.client.query.mock.calls.map((c) => String(c[0]));
}

beforeEach(() => {
  vi.clearAllMocks();
  harness.client.query.mockReset();
  harness.pool.connect.mockResolvedValue(harness.client);
});

describe("deleteDataHandler", () => {
  it("без сесії: 401", async () => {
    await expect(
      deleteDataHandler({} as Request, makeRes()),
    ).rejects.toMatchObject({ status: 401 });
    expect(harness.pool.connect).not.toHaveBeenCalled();
  });

  it("підключення ще є: 409 MONO_STILL_CONNECTED, відкат, жодного DELETE", async () => {
    harness.client.query.mockImplementation(async (sql: string) =>
      sql.includes("FROM mono_connection") ? { rowCount: 1, rows: [{}] } : {},
    );
    await expect(deleteDataHandler(req, makeRes())).rejects.toMatchObject({
      status: 409,
      code: "MONO_STILL_CONNECTED",
    });
    const log = sqlLog();
    expect(log.some((s) => /DELETE FROM/.test(s))).toBe(false);
    expect(log).toContain("ROLLBACK");
    expect(log).not.toContain("COMMIT");
    expect(harness.client.release).toHaveBeenCalledTimes(1);
  });

  it("відключено: одна транзакція видаляє лише дані користувача, відповідь із number-лічильниками", async () => {
    harness.client.query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM mono_connection"))
        return { rowCount: 0, rows: [] };
      if (sql.startsWith("DELETE FROM mono_transaction"))
        return { rowCount: 7, rows: [] };
      if (sql.startsWith("DELETE FROM mono_account"))
        return {
          rowCount: 3,
          rows: [{ is_jar: false }, { is_jar: false }, { is_jar: true }],
        };
      if (sql.startsWith("DELETE FROM mono_jar"))
        return { rowCount: 1, rows: [] };
      return { rowCount: 0, rows: [] };
    });
    const res = makeRes();
    await deleteDataHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      accountsDeleted: 2, // заглушка під банку не рахується
      transactionsDeleted: 7,
      jarsDeleted: 1,
    });
    expect(
      typeof (res.body as { transactionsDeleted: unknown }).transactionsDeleted,
    ).toBe("number");

    const log = sqlLog();
    expect(log[0]).toBe("BEGIN");
    expect(log[log.length - 1]).toBe("COMMIT");
    // Advisory-лок користувача береться першим кроком транзакції.
    expect(log[1]).toMatch(/pg_advisory_xact_lock\(hashtext\('mono_user'\)/);
    const joined = log.join("\n");
    for (const t of [
      "silpo_tx_receipt_links",
      "silpo_tx_receipt_link_rejections",
      "finyk_tx_receipt_links",
      "finyk_receipt_bank_decisions",
      "mono_ai_enrichment_queue",
      "mono_transaction",
      "mono_account",
      "mono_jar",
    ]) {
      expect(joined).toContain(t);
    }
    // Ручні витрати й клієнтські оверлеї (оп-лог) сервер не чіпає.
    for (const t of [
      "finyk_manual_expenses",
      "finyk_tx_categories",
      "finyk_tx_splits",
      "finyk_tx_notes",
      "finyk_tx_tags",
      "finyk_mono_debt_links",
      "finyk_hidden_transactions",
    ]) {
      expect(joined).not.toContain(t);
    }
    // Усі запити скоуплені на користувача із сесії.
    for (const call of harness.client.query.mock.calls) {
      const sql = String(call[0]);
      if (/DELETE FROM|FROM mono_connection/.test(sql)) {
        expect(call[1]).toEqual(["user_1"]);
      }
    }
    expect(harness.abortBackfill).toHaveBeenCalledWith("user_1");
    expect(harness.clearBackfillProgress).toHaveBeenCalledWith("user_1");
  });

  it("збій посеред видалення: ROLLBACK, помилка летить далі, клієнт повернуто в пул", async () => {
    harness.client.query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM mono_connection"))
        return { rowCount: 0, rows: [] };
      if (sql.startsWith("DELETE FROM mono_transaction"))
        throw new Error("boom");
      return { rowCount: 0, rows: [] };
    });
    await expect(deleteDataHandler(req, makeRes())).rejects.toThrow("boom");
    expect(sqlLog()).toContain("ROLLBACK");
    expect(sqlLog()).not.toContain("COMMIT");
    expect(harness.client.release).toHaveBeenCalledTimes(1);
  });
});
