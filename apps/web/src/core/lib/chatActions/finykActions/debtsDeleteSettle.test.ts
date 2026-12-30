/** Status: Active. */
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
import {
  deleteDebt,
  deleteReceivable,
  markDebtPaid,
  settleReceivable,
} from "./debts";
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

describe("явна сума платежу", () => {
  it.each([-50, "невідомо", Infinity, ""])(
    "не створює погашення боргу для значення %s",
    (amount) => {
      expect(
        markDebtPaid({
          name: "mark_debt_paid",
          input: { debt_id: DEBT.id, amount },
        }),
      ).toBe("Сума погашення має бути додатною.");
      expect(mockWrite).not.toHaveBeenCalled();
    },
  );

  it.each([-50, "невідомо", Infinity, ""])(
    "не створює повернення дебіторки для значення %s",
    (amount) => {
      expect(
        settleReceivable({
          name: "settle_receivable",
          input: { receivable_id: RECV.id, amount },
        }),
      ).toBe("Сума повернення має бути додатною.");
      expect(mockWrite).not.toHaveBeenCalled();
    },
  );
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

  it("скасовує лише нове повернення, зберігаючи попередній платіж і дохід", () => {
    const previousIncome = { id: "m_previous", amount: 200, type: "income" };
    const partlySettled = {
      ...RECV,
      linkedTxIds: [previousIncome.id],
      txLinks: { [previousIncome.id]: { role: "payment", amount: 200 } },
    };
    seed({ receivables: [partlySettled], manualExpenses: [previousIncome] });
    const out = undoable(
      settleReceivable({
        name: "settle_receivable",
        input: { receivable_id: RECV.id, note: "  Повернула решту  " },
      }),
    );
    const savedExpenses = mockWrite.mock.calls[0]![1];
    const savedReceivables = mockWrite.mock.calls[1]![1];
    expect(savedExpenses).toEqual([
      expect.objectContaining({
        type: "income",
        amount: 600,
        description: "Повернула решту",
      }),
      previousIncome,
    ]);
    seed({ receivables: savedReceivables, manualExpenses: savedExpenses });
    out.undo?.();
    expect(mockWrite).toHaveBeenNthCalledWith(3, "finyk_manual_expenses_v1", [
      previousIncome,
    ]);
    expect(mockWrite).toHaveBeenNthCalledWith(4, "finyk_recv", [partlySettled]);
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
