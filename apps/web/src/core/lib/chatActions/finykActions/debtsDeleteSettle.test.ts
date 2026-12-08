import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./dualWriteBridge", () => ({ finykChatWrite: vi.fn() }));
vi.mock("../../../../modules/finyk/lib/sqliteWriter", () => ({
  triggerManualExpenseDeleteSqliteMirror: vi.fn(),
}));

import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../../../modules/finyk/lib/sqliteReader";
import { finykChatWrite } from "./dualWriteBridge";
import { deleteDebt, deleteReceivable, settleReceivable } from "./debts";
import type { ChatActionUndoableResult } from "../types";

const mockWrite = vi.mocked(finykChatWrite);

const DEBT = { id: "d_1", name: "Олег", totalAmount: 500, linkedTxIds: [] };
const RECV = { id: "r_1", name: "Марина", amount: 800, linkedTxIds: [] };

function seed(extra: Record<string, unknown> = {}): void {
  __setFinykSqliteStateCacheForTests({
    manualDebts: [DEBT],
    receivables: [RECV],
    manualExpenses: [],
    ...extra,
  } as never);
}

const undoable = (v: unknown) => v as ChatActionUndoableResult;

beforeEach(() => {
  vi.clearAllMocks();
  clearFinykSqliteCache();
  seed();
});

describe("deleteDebt", () => {
  it("видаляє борг і undo його повертає", () => {
    const out = undoable(
      deleteDebt({ name: "delete_debt", input: { debt_id: "id:d_1" } }),
    );
    expect(out.result).toContain("Олег");
    expect(mockWrite).toHaveBeenLastCalledWith("finyk_debts", []);
    seed({ manualDebts: [] });
    out.undo!();
    expect(mockWrite).toHaveBeenLastCalledWith("finyk_debts", [DEBT]);
  });

  it("не знаходить невідомий id і не пише", () => {
    expect(
      deleteDebt({ name: "delete_debt", input: { debt_id: "x" } }),
    ).toContain("не знайдено");
    expect(
      deleteDebt({ name: "delete_debt", input: { debt_id: "" } }),
    ).toContain("Потрібен debt_id");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("на холодному кеші відмовляє", () => {
    clearFinykSqliteCache();
    expect(
      deleteDebt({ name: "delete_debt", input: { debt_id: "d_1" } }),
    ).toContain("ще завантажуються");
  });
});

describe("deleteReceivable", () => {
  it("видаляє дебіторку і undo її повертає", () => {
    const out = undoable(
      deleteReceivable({
        name: "delete_receivable",
        input: { receivable_id: "r_1" },
      }),
    );
    expect(mockWrite).toHaveBeenLastCalledWith("finyk_recv", []);
    seed({ receivables: [] });
    out.undo!();
    expect(mockWrite).toHaveBeenLastCalledWith("finyk_recv", [RECV]);
  });

  it("відмовляє на невідомому id", () => {
    expect(
      deleteReceivable({
        name: "delete_receivable",
        input: { receivable_id: "zzz" },
      }),
    ).toContain("не знайдено");
  });
});

describe("settleReceivable", () => {
  it("без суми закриває залишок ручним доходом із привʼязкою", () => {
    const out = undoable(
      settleReceivable({
        name: "settle_receivable",
        input: { receivable_id: "r_1" },
      }),
    );
    expect(out.result).toContain("дебіторку закрито");
    const expenses = mockWrite.mock.calls.find(
      (c) => c[0] === "finyk_manual_expenses_v1",
    )![1] as Array<{
      id: string;
      type: string;
      amount: number;
    }>;
    expect(expenses[0]).toMatchObject({ type: "income", amount: 800 });
    const recv = mockWrite.mock.calls.find(
      (c) => c[0] === "finyk_recv",
    )![1] as Array<{
      linkedTxIds: string[];
      txLinks: Record<string, { role: string; amount: number }>;
    }>;
    expect(recv[0]!.linkedTxIds).toEqual([expenses[0]!.id]);
    expect(recv[0]!.txLinks[expenses[0]!.id]).toEqual({
      role: "payment",
      amount: 800,
    });
  });

  it("часткове повернення не закриває дебіторку", () => {
    const out = undoable(
      settleReceivable({
        name: "settle_receivable",
        input: { receivable_id: "r_1", amount: 300 },
      }),
    );
    expect(out.result).toContain("300");
    expect(out.result).not.toContain("закрито");
  });

  it("відмовляє на невідомому id і некоректній сумі", () => {
    expect(
      settleReceivable({
        name: "settle_receivable",
        input: { receivable_id: "zzz" },
      }),
    ).toContain("не знайдено");
    expect(
      settleReceivable({
        name: "settle_receivable",
        input: { receivable_id: "r_1", amount: 0 },
      }),
    ).toContain("має бути додатною");
    expect(mockWrite).not.toHaveBeenCalled();
  });
});
