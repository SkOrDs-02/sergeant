import { describe, it, expect, vi, beforeEach } from "vitest";

const syncState = vi.fn();
const fetchAll = vi.fn();
let userId: string | null = "user_abc";

vi.mock("@shared/api", () => ({
  monoWebhookApi: { syncState: (...a: unknown[]) => syncState(...a) },
}));
vi.mock("../../../db/sqlite", () => ({
  readActiveSqliteUserId: () => userId,
  getSqliteDb: vi.fn(),
}));
vi.mock("../../../../modules/finyk/hooks/monoTransactionsLoader", () => ({
  fetchAllMonoTransactionsWithMeta: (...a: unknown[]) => fetchAll(...a),
}));

import { importMonobankRange } from "./monobank";
import type { ImportMonobankRangeAction } from "../types.finyk";

// Loose params on purpose — several tests pass invalid dates (null, "",
// malformed) to exercise the handler's validation, so cast the fixture.
function makeAction(from: unknown, to: unknown) {
  return {
    name: "import_monobank_range",
    input: { from, to },
  } as ImportMonobankRangeAction;
}

describe("importMonobankRange: валідація і чесні відмови", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    userId = "user_abc";
    syncState.mockResolvedValue({ status: "active" });
  });

  it.each([
    ["2026/01/01", "2026-01-31"],
    ["2026-01-01", "31-01-2026"],
    ["", ""],
    [null, null],
  ])("некоректний формат %s .. %s", async (from, to) => {
    expect(await importMonobankRange(makeAction(from, to))).toContain(
      "YYYY-MM-DD",
    );
    expect(syncState).not.toHaveBeenCalled();
  });

  it("from > to", async () => {
    expect(
      await importMonobankRange(makeAction("2026-03-01", "2026-01-01")),
    ).toContain("Некоректний");
  });

  it("період довший за рік відхиляється", async () => {
    const out = await importMonobankRange(
      makeAction("2024-01-01", "2026-01-01"),
    );
    expect(out).toContain("завеликий");
    expect(fetchAll).not.toHaveBeenCalled();
  });

  it("без входу в акаунт", async () => {
    userId = null;
    const out = await importMonobankRange(
      makeAction("2026-01-01", "2026-01-31"),
    );
    expect(out).toContain("без входу");
    expect(fetchAll).not.toHaveBeenCalled();
  });

  it("банк не підключено", async () => {
    syncState.mockResolvedValue({ status: "disconnected" });
    const out = await importMonobankRange(
      makeAction("2026-01-01", "2026-01-31"),
    );
    expect(out).toContain("не підключено");
    expect(fetchAll).not.toHaveBeenCalled();
  });

  it("токен недійсний", async () => {
    syncState.mockResolvedValue({ status: "invalid" });
    const out = await importMonobankRange(
      makeAction("2026-01-01", "2026-01-31"),
    );
    expect(out).toContain("Токен");
    expect(fetchAll).not.toHaveBeenCalled();
  });

  it("стан підключення не отримано", async () => {
    syncState.mockRejectedValue(new Error("net"));
    const out = await importMonobankRange(
      makeAction("2026-01-01", "2026-01-31"),
    );
    expect(out).toContain("Не вдалося перевірити");
    expect(fetchAll).not.toHaveBeenCalled();
  });

  it("сервер не віддав операції", async () => {
    fetchAll.mockRejectedValue(new Error("500"));
    const out = await importMonobankRange(
      makeAction("2026-01-01", "2026-01-31"),
    );
    expect(out).toContain("Сервер не віддав");
  });

  it("запит іде з межами періоду, верхня межа виключна", async () => {
    fetchAll.mockRejectedValue(new Error("stop"));
    await importMonobankRange(makeAction("2026-01-10", "2026-01-10"));
    const arg = fetchAll.mock.calls[0]?.[0] as { from: string; to: string };
    const span = new Date(arg.to).getTime() - new Date(arg.from).getTime();
    expect(span).toBeGreaterThanOrEqual(23 * 3_600_000);
    expect(span).toBeLessThanOrEqual(25 * 3_600_000);
  });
});
