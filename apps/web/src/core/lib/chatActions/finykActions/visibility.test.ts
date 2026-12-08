import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../../../modules/finyk/lib/sqliteReader";

vi.mock("./dualWriteBridge", () => ({
  finykChatWrite: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("./entityLookup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./entityLookup")>()),
  finykTransactionExists: vi.fn((id: string) => id !== "ghost"),
}));

import { finykChatWrite } from "./dualWriteBridge";
import { setTransactionVisibility } from "./visibility";
import type { ChatActionUndoableResult } from "../types";

const write = vi.mocked(finykChatWrite);

function seed(extra: Record<string, unknown> = {}): void {
  __setFinykSqliteStateCacheForTests({
    manualExpenses: [{ id: "m1", date: "2026-12-01", amount: 80 }],
    hiddenTransactions: [],
    excludedStatTxIds: [],
    txCategories: {},
    ...extra,
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});
afterEach(() => clearFinykSqliteCache());

describe("setTransactionVisibility", () => {
  it("restore знімає операцію зі схованих і дає undo", () => {
    seed({ hiddenTransactions: ["bank1"] });
    const out = setTransactionVisibility(
      "bank1",
      "restore",
    ) as ChatActionUndoableResult;
    expect(write).toHaveBeenCalledWith("finyk_hidden_txs", []);
    expect(out.result).toContain("повернуто");
    seed({ hiddenTransactions: [] });
    out.undo?.();
    expect(write).toHaveBeenLastCalledWith("finyk_hidden_txs", ["bank1"]);
  });

  it("restore знімає обидві форми ключа ручного запису", () => {
    seed({
      hiddenTransactions: ["m1", "manual_m1"],
      excludedStatTxIds: ["manual_m1"],
    });
    setTransactionVisibility("m1", "restore");
    expect(write).toHaveBeenCalledWith("finyk_hidden_txs", []);
    expect(write).toHaveBeenCalledWith("finyk_excluded_stat_txs", []);
  });

  it("restore видимої операції нічого не пише", () => {
    const out = setTransactionVisibility("bank1", "restore");
    expect(out).toContain("і так видима");
    expect(write).not.toHaveBeenCalled();
  });

  it("exclude додає в список виключених, ручний під manual_<id>", () => {
    setTransactionVisibility("m1", "exclude");
    expect(write).toHaveBeenCalledWith("finyk_excluded_stat_txs", [
      "manual_m1",
    ]);
  });

  it("exclude вже виключеної і прихованої не дублює", () => {
    seed({ excludedStatTxIds: ["bank1"] });
    expect(setTransactionVisibility("bank1", "exclude")).toContain(
      "уже не враховано",
    );
    seed({ hiddenTransactions: ["bank2"] });
    expect(setTransactionVisibility("bank2", "exclude")).toContain("приховано");
    expect(write).not.toHaveBeenCalled();
  });

  it("вигаданий id відхиляється", () => {
    expect(setTransactionVisibility("ghost", "restore")).toContain("ghost");
    expect(write).not.toHaveBeenCalled();
  });
});
