import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../../../modules/finyk/lib/sqliteReader";

vi.mock("./dualWriteBridge", () => ({
  finykChatWrite: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("../../../../modules/finyk/lib/sqliteWriter", () => ({
  triggerHiddenTransactionSqliteMirror: vi.fn(),
  triggerManualExpenseDeleteSqliteMirror: vi.fn(),
}));

import { finykChatWrite } from "./dualWriteBridge";
import { updateTransaction } from "./transactions";
import type { ChatActionUndoableResult } from "../types";

const mockWrite = vi.mocked(finykChatWrite);

const ROW = {
  id: "m_1",
  date: "2026-12-01T10:00:00.000Z",
  description: "Кава",
  amount: 120,
  category: "food",
  type: "expense",
};

function seed(extra: Record<string, unknown> = {}): void {
  __setFinykSqliteStateCacheForTests({
    manualExpenses: [ROW, { ...ROW, id: "m_2", description: "Хліб" }],
    ...extra,
  } as never);
}

const act = (input: Record<string, unknown>) =>
  updateTransaction({
    name: "update_transaction",
    input: { tx_id: "m_1", ...input },
  } as never);

beforeEach(() => {
  vi.clearAllMocks();
  clearFinykSqliteCache();
  seed();
});

describe("updateTransaction", () => {
  it("змінює суму й опис лише цього запису та віддає undo", () => {
    const out = act({ amount: 150, description: " Лате " });
    expect(typeof out).toBe("object");
    const written = mockWrite.mock.calls[0]![1] as Array<typeof ROW>;
    expect(written.find((e) => e.id === "m_1")).toMatchObject({
      amount: 150,
      description: "Лате",
    });
    expect(written.find((e) => e.id === "m_2")!.description).toBe("Хліб");
    (out as ChatActionUndoableResult).undo!();
    const restored = mockWrite.mock.calls.at(-1)![1] as Array<typeof ROW>;
    expect(restored.find((e) => e.id === "m_1")).toEqual(ROW);
  });

  it("приймає id у формі manual_<id> зі списку Операцій", () => {
    const out = act({ tx_id: "manual_m_1", amount: 99 });
    expect(typeof out).toBe("object");
  });

  it("відмовляє без жодного поля для зміни", () => {
    expect(act({})).toContain("Не вказано, що змінити");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("відмовляє на некоректній сумі і не пише", () => {
    expect(act({ amount: -5 })).toContain("Некоректна сума");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("не знаходить невідомий id", () => {
    expect(act({ tx_id: "nope", amount: 10 })).toContain("Не знайшов операцію");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("відмовляє на невідомій категорії", () => {
    expect(act({ category: "no_such_cat" })).toContain("Не знайшов категорію");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("на холодному кеші нічого не пише", () => {
    clearFinykSqliteCache();
    expect(act({ amount: 10 })).toContain("ще завантажуються");
    expect(mockWrite).not.toHaveBeenCalled();
  });
});
