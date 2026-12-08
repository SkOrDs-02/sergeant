import { describe, it, expect, vi, beforeEach } from "vitest";

const fetchAll = vi.fn();
const writeTx = vi.fn();
const deleteTx = vi.fn();
const migrate = vi.fn();

vi.mock("@shared/api", () => ({
  monoWebhookApi: { syncState: async () => ({ status: "active" }) },
}));
vi.mock("../../../db/sqlite", () => ({
  readActiveSqliteUserId: () => "user_abc",
  getSqliteDb: async () => ({
    migrationClient: () => ({ all: async () => [] }),
  }),
}));
vi.mock("../../../../modules/finyk/hooks/monoTransactionsLoader", () => ({
  fetchAllMonoTransactionsWithMeta: (...a: unknown[]) => fetchAll(...a),
}));
vi.mock("../../../../modules/finyk/lib/clientMigrate", () => ({
  migrateFinyk: (...a: unknown[]) => migrate(...a),
}));
vi.mock("../../../../modules/finyk/lib/monoMirror", () => ({
  writeMonoTransactions: (...a: unknown[]) => writeTx(...a),
  deleteMonoTransactionsByIds: (...a: unknown[]) => deleteTx(...a),
}));

import { importMonobankRange } from "./monobank";
import type { ImportMonobankRangeAction } from "../types.finyk";

const action = {
  name: "import_monobank_range",
  input: { from: "2026-01-01", to: "2026-01-31" },
} as ImportMonobankRangeAction;

function dto(id: string) {
  return {
    monoTxId: id,
    time: "2026-01-05T10:00:00.000Z",
    amount: -12000,
    description: "Кава",
    mcc: 5814,
    currencyCode: 980,
  };
}

describe("importMonobankRange: запис у дзеркало", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writeTx.mockResolvedValue(undefined);
    deleteTx.mockResolvedValue(undefined);
    migrate.mockResolvedValue(undefined);
  });

  it("пише операції й називає кількість та період", async () => {
    fetchAll.mockResolvedValue({
      transactions: [dto("a1"), dto("a2")],
      deletedIds: [],
      truncated: false,
    });
    const out = await importMonobankRange(action);
    expect(writeTx).toHaveBeenCalledTimes(1);
    expect(deleteTx).not.toHaveBeenCalled();
    expect(out).toContain("2026-01-01 - 2026-01-31");
    expect(out).toContain("2 операцій");
    expect(out).toContain("нову історію ця дія не запитує");
  });

  it("надгробки застосовуються", async () => {
    fetchAll.mockResolvedValue({
      transactions: [dto("a1")],
      deletedIds: ["gone1"],
      truncated: false,
    });
    await importMonobankRange(action);
    expect(deleteTx).toHaveBeenCalledWith(expect.anything(), "user_abc", [
      "gone1",
    ]);
  });

  it("порожній період: чесно про те, що сервер нічого не має", async () => {
    fetchAll.mockResolvedValue({
      transactions: [],
      deletedIds: [],
      truncated: false,
    });
    const out = await importMonobankRange(action);
    expect(out).toContain("не має операцій");
    expect(out).not.toContain("Підтягнув");
  });

  it("обрізаний список позначається", async () => {
    fetchAll.mockResolvedValue({
      transactions: [dto("a1")],
      deletedIds: [],
      truncated: true,
    });
    expect(await importMonobankRange(action)).toContain("обрізано");
  });

  it("збій запису не видається за успіх", async () => {
    fetchAll.mockResolvedValue({
      transactions: [dto("a1")],
      deletedIds: [],
      truncated: false,
    });
    writeTx.mockRejectedValue(new Error("disk"));
    const out = await importMonobankRange(action);
    expect(out).toContain("не зберіг");
    expect(out).not.toContain("Підтягнув");
  });
});
