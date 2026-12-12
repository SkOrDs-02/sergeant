import { afterEach, describe, expect, it, vi } from "vitest";
import {
  __resetFinykManualExpenseConflictsForTests,
  getFinykManualExpenseConflictsSnapshot,
} from "../../modules/finyk/lib/conflicts/store";
import {
  captureManualExpenseConflict,
  isFinykManualExpenseConflict,
} from "./finykManualExpenseConflict";

const META = { table: "finyk_manual_expenses", op: "upsert" };

function client(rows: unknown[]) {
  return { all: vi.fn().mockResolvedValue(rows) } as never;
}

afterEach(() => __resetFinykManualExpenseConflictsForTests());

describe("продюсер конфлікту ручних витрат", () => {
  it("lww_conflict на finyk_manual_expenses кладе конфлікт у стор", async () => {
    const c = client([
      {
        row: JSON.stringify({ id: "tx-1", data_json: '{"amount":42}' }),
        client_ts: "2026-11-29T10:00:00.000Z",
      },
    ]);
    const ok = await captureManualExpenseConflict(
      c,
      7,
      "lww_conflict",
      META,
      () => 123,
    );
    expect(ok).toBe(true);
    expect(getFinykManualExpenseConflictsSnapshot().conflicts).toEqual([
      {
        transactionId: "tx-1",
        reason: "lww_conflict",
        localDataJson: '{"amount":42}',
        attemptedClientTs: "2026-11-29T10:00:00.000Z",
        detectedAt: 123,
      },
    ]);
  });

  it("інша таблиця чи інша причина: нічого не пишемо й не читаємо", async () => {
    const c = client([]);
    expect(
      await captureManualExpenseConflict(c, 1, "lww_conflict", {
        table: "finyk_budgets",
        op: "upsert",
      }),
    ).toBe(false);
    expect(await captureManualExpenseConflict(c, 1, "fk_violation", META)).toBe(
      false,
    );
    expect(isFinykManualExpenseConflict("lww_conflict", undefined)).toBe(false);
    expect(getFinykManualExpenseConflictsSnapshot().conflicts).toHaveLength(0);
    expect((c as { all: ReturnType<typeof vi.fn> }).all).not.toHaveBeenCalled();
  });

  it("зламаний рядок опа не кидає й не пише", async () => {
    const c = client([{ row: "{not json", client_ts: "x" }]);
    await expect(
      captureManualExpenseConflict(c, 1, "tombstoned", META),
    ).resolves.toBe(false);
    expect(getFinykManualExpenseConflictsSnapshot().conflicts).toHaveLength(0);
  });
});
