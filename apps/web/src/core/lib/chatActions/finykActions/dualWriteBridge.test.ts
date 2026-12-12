// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Дзеркало в SQLite — асинхронний побічний ефект, якому потрібна жива база.
// Тут перевіряємо саме те, що міст передає в нього: `prev → next` від
// КАНОНІЧНОГО кешу (data-08), а не від порожнього kv.
const mirror = vi.hoisted(() => ({
  mirrorFinykChatDualWrite: vi.fn(async () => true),
  mirrorFinykChatMonthlyPlan: vi.fn(async () => true),
  mirrorFinykChatPrefs: vi.fn(async () => true),
}));
vi.mock("../../../../modules/finyk/lib/sqliteWriter/chatBridge", () => mirror);

import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
  getCachedFinykSqliteState,
} from "../../../../modules/finyk/lib/sqliteReader";
import { diffFinykDualWriteOps } from "../../../../modules/finyk/lib/sqliteWriter/diff";
import { finykChatWrite } from "./dualWriteBridge";
import { captureChatWrites } from "../chatWrites";
import { markDebtPaid } from "./debts";
import { setBudgetLimit, setMonthlyPlan } from "./budgets";

const uiDebt = {
  id: "d_ui",
  name: "Борг з UI",
  totalAmount: 1000,
  dueDate: "",
  emoji: "",
  linkedTxIds: [] as string[],
};

/** Сід кешу SQLite без повної типізації рядків — тестам досить мінімуму полів. */
function seedFinykCache(partial: Record<string, unknown>): void {
  __setFinykSqliteStateCacheForTests(partial as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearFinykSqliteCache();
});
afterEach(() => {
  localStorage.clear();
  clearFinykSqliteCache();
});

function lastSliceDiff() {
  const call = mirror.mirrorFinykChatDualWrite.mock.calls.at(-1) as unknown as
    Parameters<typeof diffFinykDualWriteOps> | undefined;
  if (!call) throw new Error("mirrorFinykChatDualWrite не викликано");
  return diffFinykDualWriteOps(call[0], call[1]);
}

describe("finykChatWrite: prev береться з кешу SQLite", () => {
  it("видалення елемента емітить delete, хоча kv порожній", () => {
    seedFinykCache({ manualDebts: [uiDebt] });
    // kv порожній: UI його не пише. Раніше prev=[] → delete не емітився.
    void finykChatWrite("finyk_debts", []);
    expect(lastSliceDiff()).toEqual([
      expect.objectContaining({ kind: "blob-delete", id: "d_ui" }),
    ]);
  });

  it("додавання не чіпає решту рядків із кешу (лише один upsert)", () => {
    seedFinykCache({ manualDebts: [uiDebt] });
    void finykChatWrite("finyk_debts", [uiDebt, { ...uiDebt, id: "d_new" }]);
    expect(lastSliceDiff()).toEqual([
      expect.objectContaining({
        kind: "blob-upsert",
        entry: expect.objectContaining({ id: "d_new" }),
      }),
    ]);
  });

  it("оптимістично патчить кеш: наступний екзекутор бачить попередній запис", () => {
    seedFinykCache({});
    setBudgetLimit({
      name: "set_budget_limit",
      input: { category_id: "food", limit: 1000 },
    });
    setBudgetLimit({
      name: "set_budget_limit",
      input: { category_id: "food", limit: 2000 },
    });
    const budgets = getCachedFinykSqliteState().budgets;
    // Другий виклик оновив той самий ліміт, а не додав дубль.
    expect(budgets).toHaveLength(1);
    expect(budgets[0]).toMatchObject({ categoryId: "food", limit: 2000 });
  });

  it("два set_monthly_plan поспіль: другий не стирає поле першого", () => {
    seedFinykCache({
      monthlyPlan: { income: "50000", expense: "25000", savings: "10000" },
    });
    setMonthlyPlan({ name: "set_monthly_plan", input: { income: 60000 } });
    setMonthlyPlan({ name: "set_monthly_plan", input: { expense: 30000 } });
    expect(getCachedFinykSqliteState().monthlyPlan).toEqual({
      income: "60000",
      expense: "30000",
      savings: "10000",
    });
  });

  it("холодний кеш не патчиться (нічого оптимістично вигадувати)", () => {
    void finykChatWrite("finyk_debts", [uiDebt]);
    expect(getCachedFinykSqliteState().refreshedAt).toBeNull();
    expect(getCachedFinykSqliteState().manualDebts).toEqual([]);
  });
});

describe("finykChatWrite: місячний план", () => {
  it("передає повний наступний план і знімок prev ДО патча кешу", () => {
    seedFinykCache({
      monthlyPlan: { income: "50000", expense: "25000", savings: "10000" },
    });
    setMonthlyPlan({ name: "set_monthly_plan", input: { expense: 30000 } });

    expect(mirror.mirrorFinykChatMonthlyPlan).toHaveBeenCalledTimes(1);
    const [nextJson, prevJson] = mirror.mirrorFinykChatMonthlyPlan.mock
      .calls[0] as unknown as [string, string];
    // Частковий виклик НЕ стер решту полів: у next є і income, і savings.
    expect(JSON.parse(nextJson)).toEqual({
      income: "50000",
      expense: "30000",
      savings: "10000",
    });
    expect(JSON.parse(prevJson)).toEqual({
      income: "50000",
      expense: "25000",
      savings: "10000",
    });
  });

  it("undo повертає повний попередній план, а не порожній", () => {
    seedFinykCache({
      monthlyPlan: { income: "50000", expense: "25000", savings: "10000" },
    });
    const out = setMonthlyPlan({
      name: "set_monthly_plan",
      input: { income: 60000 },
    });
    if (typeof out === "string" || !("undo" in out)) throw new Error("no undo");
    out.undo?.();
    const [undoJson] = mirror.mirrorFinykChatMonthlyPlan.mock
      .calls[1] as unknown as [string, string];
    expect(JSON.parse(undoJson)).toEqual({
      income: "50000",
      expense: "25000",
      savings: "10000",
    });
  });
});

describe("mark_debt_paid поверх боргу з UI (наскрізно через міст)", () => {
  it("закритий борг лишається (logic-03), виплата додається, kv не потрібен", () => {
    seedFinykCache({ manualDebts: [uiDebt] });
    const out = markDebtPaid({
      name: "mark_debt_paid",
      input: { debt_id: "d_ui", amount: 1000 },
    });
    expect(typeof out === "object" ? out.result : out).toContain(
      "борг закрито",
    );

    const calls = mirror.mirrorFinykChatDualWrite.mock
      .calls as unknown as Array<Parameters<typeof diffFinykDualWriteOps>>;
    const allOps = calls.flatMap(([prev, next]) =>
      diffFinykDualWriteOps(prev, next),
    );
    // Борг не видаляється: оновлюється запис (linkedTxIds із платежем).
    expect(allOps).not.toContainEqual(
      expect.objectContaining({ kind: "blob-delete", id: "d_ui" }),
    );
    expect(allOps).toContainEqual(
      expect.objectContaining({
        kind: "blob-upsert",
        table: "finyk_debts",
        entry: expect.objectContaining({ id: "d_ui" }),
      }),
    );
    expect(allOps).toContainEqual(
      expect.objectContaining({
        kind: "blob-upsert",
        table: "finyk_manual_expenses",
      }),
    );
  });
});

// rel-16: міст віддає підтвердження запису і реєструє його в збирачі батча.
describe("finykChatWrite: підтвердження довговічності (rel-16)", () => {
  it("віддає результат дзеркала (true і false) для слайсів і місячного плану", async () => {
    seedFinykCache({ manualDebts: [uiDebt] });
    await expect(finykChatWrite("finyk_debts", [])).resolves.toBe(true);

    mirror.mirrorFinykChatDualWrite.mockResolvedValueOnce(false);
    await expect(finykChatWrite("finyk_debts", [uiDebt])).resolves.toBe(false);

    mirror.mirrorFinykChatMonthlyPlan.mockResolvedValueOnce(false);
    await expect(
      finykChatWrite("finyk_monthly_plan", { income: "1" }),
    ).resolves.toBe(false);
  });

  it("ключ поза dual-write-контрактом лишається LS-only і віддає true", async () => {
    await expect(finykChatWrite("finyk_unknown_key", { a: 1 })).resolves.toBe(
      true,
    );
    expect(mirror.mirrorFinykChatDualWrite).not.toHaveBeenCalled();
  });

  it("у межах батча запис потрапляє в збирач", async () => {
    seedFinykCache({ manualDebts: [uiDebt] });
    mirror.mirrorFinykChatDualWrite.mockResolvedValueOnce(false);
    const { writes } = captureChatWrites(() => {
      void finykChatWrite("finyk_debts", []);
    });
    expect(writes).toHaveLength(1);
    await expect(writes[0]).resolves.toBe(false);
  });
});

describe("finykChatWrite: нові ключі нотаток, тегів, виключень і правил", () => {
  it("нотатки йдуть слайсом, а не LS-only", () => {
    seedFinykCache({ txNotes: {} });
    void finykChatWrite("finyk_tx_notes", { tx1: "кава з Олею" });
    expect(mirror.mirrorFinykChatDualWrite).toHaveBeenCalledTimes(1);
    expect(getCachedFinykSqliteState().txNotes).toEqual({ tx1: "кава з Олею" });
  });

  it("теги йдуть слайсом і патчать кеш", () => {
    seedFinykCache({ txTags: {} });
    void finykChatWrite("finyk_tx_tags", { tx1: ["подарунок"] });
    expect(mirror.mirrorFinykChatDualWrite).toHaveBeenCalledTimes(1);
    expect(getCachedFinykSqliteState().txTags).toEqual({ tx1: ["подарунок"] });
  });

  it("виключені зі статистики пишуться полем prefs зі знімком prev", () => {
    seedFinykCache({ excludedStatTxIds: ["a"] });
    void finykChatWrite("finyk_excluded_stat_txs", ["a", "b"]);
    expect(mirror.mirrorFinykChatPrefs).toHaveBeenCalledWith(
      { excludedStatTxIdsJson: '["a","b"]' },
      { excludedStatTxIdsJson: '["a"]' },
    );
    expect(getCachedFinykSqliteState().excludedStatTxIds).toEqual(["a", "b"]);
  });

  it("правила продавців пишуться полем prefsJson", () => {
    seedFinykCache({ merchantRules: [] });
    void finykChatWrite("finyk_merchant_rules", []);
    expect(mirror.mirrorFinykChatPrefs).toHaveBeenCalledTimes(1);
    const [patch, prev] = mirror.mirrorFinykChatPrefs.mock
      .calls[0] as unknown as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(Object.keys(patch)).toEqual(["prefsJson"]);
    expect(Object.keys(prev)).toEqual(["prefsJson"]);
  });

  it("віддає результат дзеркала prefs (false не маскується)", async () => {
    seedFinykCache({ excludedStatTxIds: [] });
    mirror.mirrorFinykChatPrefs.mockResolvedValueOnce(false);
    await expect(
      finykChatWrite("finyk_excluded_stat_txs", ["x"]),
    ).resolves.toBe(false);
  });
});
