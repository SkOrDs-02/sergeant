import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
  getCachedFinykSqliteState,
} from "../../../../modules/finyk/lib/sqliteReader";

// Справжній міст завжди повертає `Promise<boolean>`; на ньому `createTransaction`
// чекає запис перед подією для Рутини.
vi.mock("./dualWriteBridge", () => ({
  finykChatWrite: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("../../../../modules/finyk/utils", () => ({
  resolveExpenseCategoryMeta: vi.fn(() => null),
}));
vi.mock("../../../../modules/finyk/lib/sqliteWriter", () => ({
  triggerHiddenTransactionSqliteMirror: vi.fn(),
  triggerManualExpenseDeleteSqliteMirror: vi.fn(),
}));
// `hideTransaction` / `splitTransaction` проганяють id через guard проти
// вигаданих моделлю ідентифікаторів (`entityLookup`), а той читає реальні
// SQLite- і Mono-кеші — у юніт-тесті вони порожні, тож кожен виклик впирався
// б у «Не знайшов транзакцію». Підміняємо лише перевірки існування;
// нормалізація та тексти помилок лишаються справжні, а саму відмову guard-а
// покриває сусідній `guards.test.ts`.
vi.mock("./entityLookup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./entityLookup")>()),
  finykTransactionExists: vi.fn(() => true),
  finykCategoryExists: vi.fn(() => true),
}));

import { stripTechnicalIds } from "../../chatDisplayText";
import { finykChatWrite } from "./dualWriteBridge";
import * as entityLookup from "./entityLookup";
import { resolveExpenseCategoryMeta } from "../../../../modules/finyk/utils";
import {
  triggerHiddenTransactionSqliteMirror,
  triggerManualExpenseDeleteSqliteMirror,
} from "../../../../modules/finyk/lib/sqliteWriter";
import {
  createTransaction,
  deleteTransaction,
  hideTransaction,
  splitTransaction,
} from "./transactions";
import type { ChatActionUndoableResult } from "../types";

const mockWrite = vi.mocked(finykChatWrite);
const mockResolveMeta = vi.mocked(resolveExpenseCategoryMeta);
const mockHiddenMirror = vi.mocked(triggerHiddenTransactionSqliteMirror);
const mockDeleteMirror = vi.mocked(triggerManualExpenseDeleteSqliteMirror);

function isUndoable(
  out: ReturnType<typeof createTransaction>,
): out is ChatActionUndoableResult {
  return typeof out === "object" && out !== null && "undo" in out;
}

/** Ручна витрата 80 грн: спліти в тестах 50 + 30 дають рівно її суму. */
const TX1 = {
  id: "tx1",
  date: "2026-04-22",
  description: "АТБ",
  amount: 80,
  category: "food",
};

/** Сід кешу SQLite без повної типізації рядків — тестам досить мінімуму полів. */
function seedFinykCache(partial: Record<string, unknown>): void {
  __setFinykSqliteStateCacheForTests(partial as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockWrite.mockResolvedValue(true);
  // data-08: стан читається з прогрітого кешу SQLite (не з kv) — тести
  // перезасівають його через `__setFinykSqliteStateCacheForTests`.
  mockResolveMeta.mockReturnValue(null);
  // hide/split валідують існування tx через entityLookup (гард проти
  // вигаданих моделлю id, 2ae99a1) — happy-path кейси сідять "tx1" у кеш.
  seedFinykCache({
    manualExpenses: [TX1],
    customCategories: [{ id: "custom_cat", label: "Кастомна" }],
  });
});

afterEach(() => {
  clearFinykSqliteCache();
});

// ─── createTransaction ──────────────────────────────────────────────────────

describe("createTransaction", () => {
  it("зберігає явну дату як київський день незалежно від TZ хоста", () => {
    const out = createTransaction({
      name: "create_transaction",
      input: { amount: 100, type: "expense", date: "2026-08-04" },
    });
    expect(typeof out).not.toBe("string");
    const saved = mockWrite.mock.calls.find(
      (c) => c[0] === "finyk_manual_expenses_v1",
    );
    expect(saved).toBeDefined();
    // Нова витрата йде першою (unshift) поверх засіяного в кеш "tx1".
    const tx = (saved?.[1] as Array<{ date: string }>)[0];
    // Минулий день без часу — плейсхолдер «лише день», як у формі ручної
    // витрати (`toExpenseInstant`): UTC-полудень тримає 2026-08-04 у будь-якому
    // TZ, а не київська північ, що показувалась як «00:00» (prod-2026-11-30).
    expect(tx?.date).toBe("2026-08-04T12:00:00.000Z");
  });

  it("сьогоднішня дата від моделі отримує час запису, а не «00:00»", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-30T09:15:00.000Z"));
      createTransaction({
        name: "create_transaction",
        input: { amount: 50, type: "expense", date: "2026-11-30" },
      });
      const saved = mockWrite.mock.calls.find(
        (c) => c[0] === "finyk_manual_expenses_v1",
      );
      const tx = (saved?.[1] as Array<{ date: string }>)[0];
      expect(tx?.date).toBe("2026-11-30T09:15:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("результат несе id і підказку моделі, що запис ручний (видалення — delete)", () => {
    const out = createTransaction({
      name: "create_transaction",
      input: { amount: 50, type: "expense", description: "кава" },
    });
    const text = typeof out === "string" ? out : out.result;
    expect(text).toMatch(
      /записано \(id:m_[^)]+\) \(для моделі: .*delete_transaction/,
    );
  });

  it("returns error for non-numeric amount", () => {
    const out = createTransaction({
      name: "create_transaction",
      input: { amount: "not-a-number" },
    });
    expect(out).toBe("Некоректна сума операції.");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("returns error for zero amount", () => {
    const out = createTransaction({
      name: "create_transaction",
      input: { amount: 0 },
    });
    expect(out).toBe("Некоректна сума операції.");
  });

  it("returns error for negative amount", () => {
    const out = createTransaction({
      name: "create_transaction",
      input: { amount: -50 },
    });
    expect(out).toBe("Некоректна сума операції.");
  });

  it("defaults to expense type when type is not 'income'", () => {
    const out = createTransaction({
      name: "create_transaction",
      input: { amount: 100, description: "кава" },
    }) as ChatActionUndoableResult;
    expect(out.result).toContain("Витрату");
    expect(mockWrite).toHaveBeenCalledWith(
      "finyk_manual_expenses_v1",
      expect.arrayContaining([expect.objectContaining({ type: "expense" })]),
    );
  });

  it("records income when type is 'income'", () => {
    const out = createTransaction({
      name: "create_transaction",
      input: { type: "income", amount: 5000, description: "зарплата" },
    }) as ChatActionUndoableResult;
    expect(out.result).toContain("Дохід");
    expect(mockWrite).toHaveBeenCalledWith(
      "finyk_manual_expenses_v1",
      expect.arrayContaining([expect.objectContaining({ type: "income" })]),
    );
  });

  it("stores absolute amount regardless of sign", () => {
    createTransaction({
      name: "create_transaction",
      input: { amount: 250 },
    });
    const written = mockWrite.mock.calls[0]![1] as Array<{ amount: number }>;
    expect(written[0]?.amount).toBe(250);
  });

  it("includes category label from resolveExpenseCategoryMeta in result", () => {
    mockResolveMeta.mockReturnValue({ id: "food", label: "🛒 Продукти" });
    const out = createTransaction({
      name: "create_transaction",
      input: { amount: 100, category: "food" },
    }) as ChatActionUndoableResult;
    expect(out.result).toContain("🛒 Продукти");
  });

  it("falls back to raw category text when no meta is resolved", () => {
    mockResolveMeta.mockReturnValue(null);
    const out = createTransaction({
      name: "create_transaction",
      input: { amount: 100, category: "custom_cat" },
    }) as ChatActionUndoableResult;
    expect(out.result).toContain("custom_cat");
  });

  it("prepends the new entry so it is written first", () => {
    seedFinykCache({
      manualExpenses: [{ id: "m_old", amount: 10, date: "2026-04-22" }],
    });
    createTransaction({
      name: "create_transaction",
      input: { amount: 20 },
    });
    const written = mockWrite.mock.calls[0]![1] as Array<{ id: string }>;
    expect(written).toHaveLength(2);
    expect(written[0]?.id).not.toBe("m_old");
    expect(written[1]?.id).toBe("m_old");
  });

  it("returns an undoable result with a manual-expense id", () => {
    const out = createTransaction({
      name: "create_transaction",
      input: { amount: 100 },
    });
    expect(isUndoable(out)).toBe(true);
    expect((out as ChatActionUndoableResult).result).toMatch(/id:m_/);
  });

  describe("undo", () => {
    it("removes only the just-created entry", () => {
      const out = createTransaction({
        name: "create_transaction",
        input: { amount: 100 },
      }) as ChatActionUndoableResult;
      const written = mockWrite.mock.calls[0]![1] as Array<{ id: string }>;
      const newId = written[0]!.id;

      vi.clearAllMocks();
      seedFinykCache({
        manualExpenses: [
          { id: newId, amount: 100, date: "2026-04-22" },
          { id: "m_other", amount: 50, date: "2026-04-22" },
        ],
      });
      out.undo?.();

      const afterUndo = mockWrite.mock.calls[0]![1] as Array<{ id: string }>;
      expect(afterUndo).toHaveLength(1);
      expect(afterUndo[0]?.id).toBe("m_other");
      expect(mockDeleteMirror).toHaveBeenCalledWith(newId);
    });

    it("is idempotent — a second undo call does not write again", () => {
      const out = createTransaction({
        name: "create_transaction",
        input: { amount: 100 },
      }) as ChatActionUndoableResult;
      const written = mockWrite.mock.calls[0]![1] as Array<{ id: string }>;
      const newId = written[0]!.id;

      vi.clearAllMocks();
      seedFinykCache({ manualExpenses: [] }); // already removed elsewhere
      out.undo?.();

      expect(mockWrite).not.toHaveBeenCalled();
      // The SQLite mirror soft-delete still fires — idempotent by design.
      expect(mockDeleteMirror).toHaveBeenCalledWith(newId);
    });
  });
});

// ─── hideTransaction ────────────────────────────────────────────────────────

describe("hideTransaction", () => {
  // Ручний запис ховається під `manual_<id>`: сирий id не бачать ні Огляд,
  // ні Операції, тож приховане з чату лишалось у статистиці.
  it("ховає ручний запис під канонічним ключем manual_<id>", () => {
    const out = hideTransaction({
      name: "hide_transaction",
      input: { tx_id: "tx1" },
    });
    expect(out).toContain("tx1");
    expect(out).toContain("приховано");
    expect(mockWrite).toHaveBeenCalledWith("finyk_hidden_txs", ["manual_tx1"]);
  });

  // Перевірка першої хвилі 2026-11-18: людина бачила лише id. Підпис
  // операції (опис і сума) тепер у результаті, id лишається моделі в `(id:…)`.
  it("називає операцію людським підписом, а id тримає лише в (id:…)", () => {
    const out = hideTransaction({
      name: "hide_transaction",
      input: { tx_id: "tx1" },
    });
    expect(out).toBe(
      "Операцію «АТБ» на 80 грн приховано зі статистики (id:tx1)",
    );
  });

  it("банківську операцію ховає за її власним id", () => {
    seedFinykCache({ manualExpenses: [] });
    hideTransaction({ name: "hide_transaction", input: { tx_id: "bank1" } });
    expect(mockWrite).toHaveBeenCalledWith("finyk_hidden_txs", ["bank1"]);
  });

  it("mirrors the hidden tx into SQLite", () => {
    hideTransaction({ name: "hide_transaction", input: { tx_id: "tx1" } });
    expect(mockHiddenMirror).toHaveBeenCalledWith("manual_tx1");
  });

  it("is idempotent when the tx is already hidden", () => {
    seedFinykCache({
      manualExpenses: [{ id: "tx1", amount: 200, date: "2026-04-22" }],
      hiddenTransactions: ["manual_tx1"],
    });
    hideTransaction({ name: "hide_transaction", input: { tx_id: "tx1" } });
    expect(mockWrite).not.toHaveBeenCalled();
    // Mirror still fires — safe to re-trigger a soft-delete-style upsert.
    expect(mockHiddenMirror).toHaveBeenCalledWith("manual_tx1");
  });
});

// ─── deleteTransaction ──────────────────────────────────────────────────────

describe("deleteTransaction", () => {
  it("returns an error for an empty tx_id", () => {
    const out = deleteTransaction({
      name: "delete_transaction",
      input: { tx_id: "" },
    });
    expect(out).toContain("Потрібен tx_id");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("refuses to delete a non-manual (bank) transaction", () => {
    const out = deleteTransaction({
      name: "delete_transaction",
      input: { tx_id: "bank_123" },
    });
    expect(out).toContain("hide_transaction");
    // id моделі — у `(id:…)`, звідки його вирізає показ (`chatDisplayText`).
    expect(out).toContain("не видалено (id:bank_123)");
    expect(stripTechnicalIds(String(out))).not.toContain("bank_123");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("returns an error when the manual tx is not found", () => {
    seedFinykCache({ manualExpenses: [] });
    vi.mocked(entityLookup.finykTransactionExists).mockReturnValueOnce(false);
    const out = deleteTransaction({
      name: "delete_transaction",
      input: { tx_id: "m_ghost" },
    });
    expect(out).toContain("Не знайшов операцію (id:m_ghost)");
    expect(stripTechnicalIds(String(out))).not.toContain("m_ghost");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("removes the manual tx and mirrors the delete", () => {
    seedFinykCache({
      manualExpenses: [
        { id: "m_1", amount: 1, date: "2026-04-22" },
        { id: "m_2", amount: 2, date: "2026-04-22" },
      ],
    });
    const out = deleteTransaction({
      name: "delete_transaction",
      input: { tx_id: "m_1" },
    });
    expect(out).toBe("Операцію на 1 грн видалено (id:m_1)");
    expect(mockWrite).toHaveBeenCalledWith("finyk_manual_expenses_v1", [
      { id: "m_2", amount: 2, date: "2026-04-22" },
    ]);
    expect(mockDeleteMirror).toHaveBeenCalledWith("m_1");
  });
});

// ─── splitTransaction ───────────────────────────────────────────────────────

describe("splitTransaction", () => {
  it("returns an error for an empty tx_id", () => {
    const out = splitTransaction({
      name: "split_transaction",
      input: {
        tx_id: "",
        parts: [
          { category_id: "food", amount: 10 },
          { category_id: "transport", amount: 20 },
        ],
      },
    });
    expect(out).toBe("Потрібен tx_id.");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("returns an error for fewer than 2 parts", () => {
    const out = splitTransaction({
      name: "split_transaction",
      input: { tx_id: "tx1", parts: [{ category_id: "food", amount: 10 }] },
    });
    expect(out).toContain("2 частини");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("persists the split under finyk_tx_splits keyed by tx id", () => {
    splitTransaction({
      name: "split_transaction",
      input: {
        tx_id: "tx1",
        parts: [
          { category_id: "food", amount: 50 },
          { category_id: "transport", amount: 30 },
        ],
      },
    });
    expect(mockWrite).toHaveBeenCalledWith("finyk_tx_splits", {
      tx1: [
        { categoryId: "food", amount: 50 },
        { categoryId: "transport", amount: 30 },
      ],
    });
  });

  it("uses category label when resolved, raw id otherwise", () => {
    mockResolveMeta.mockImplementation((id) =>
      id === "food" ? { id: "food", label: "🛒 Продукти" } : null,
    );
    const out = splitTransaction({
      name: "split_transaction",
      input: {
        tx_id: "tx1",
        parts: [
          { category_id: "food", amount: 50 },
          { category_id: "custom_cat", amount: 30 },
        ],
      },
    });
    expect(isUndoable(out)).toBe(true);
    const text = (out as ChatActionUndoableResult).result;
    expect(text).toContain("🛒 Продукти: 50 грн");
    expect(text).toContain("custom_cat: 30 грн");
  });

  it("бере модуль від'ємної суми частини", () => {
    splitTransaction({
      name: "split_transaction",
      input: {
        tx_id: "tx1",
        parts: [
          { category_id: "food", amount: -50 },
          { category_id: "transport", amount: 30 },
        ],
      },
    });
    const written = mockWrite.mock.calls[0]![1] as Record<
      string,
      Array<{ amount: number }>
    >;
    expect(written["tx1"]![0]?.amount).toBe(50);
  });

  // Сума частин замінює суму операції в статистиці й лімітах, тож розподіл
  // не на суму операції завищував би витрати місяця.
  it("відмовляє, коли частини не дають суму операції або є нульова частина", () => {
    const parts = (a: unknown, b: unknown) => ({
      name: "split_transaction" as const,
      input: {
        tx_id: "tx1",
        parts: [
          { category_id: "food", amount: a as number },
          { category_id: "transport", amount: b as number },
        ],
      },
    });
    expect(splitTransaction(parts(50, 50))).toContain(
      "частини дають 100 грн, а операція на 80 грн",
    );
    expect(splitTransaction(parts(80, 0))).toContain("більшою за 0");
    expect(splitTransaction(parts(80, "abc"))).toContain("більшою за 0");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("відмовляє розділяти дохід", () => {
    seedFinykCache({
      manualExpenses: [{ ...TX1, type: "income" }],
    });
    const out = splitTransaction({
      name: "split_transaction",
      input: {
        tx_id: "tx1",
        parts: [
          { category_id: "food", amount: 50 },
          { category_id: "transport", amount: 30 },
        ],
      },
    });
    expect(out).toContain("лише витрату");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("merges into existing splits for other tx ids", () => {
    seedFinykCache({
      manualExpenses: [TX1],
      txSplits: { "tx-existing": [{ categoryId: "food", amount: 10 }] },
    });
    splitTransaction({
      name: "split_transaction",
      input: {
        tx_id: "tx1",
        parts: [
          { category_id: "food", amount: 50 },
          { category_id: "transport", amount: 30 },
        ],
      },
    });
    const written = mockWrite.mock.calls[0]![1] as Record<string, unknown>;
    expect(written).toHaveProperty("tx-existing");
    expect(written).toHaveProperty("tx1");
  });

  // logic-03: split_transaction перезаписує спліти tx без підтвердження;
  // за політикою TOOL_RISK (рішення #8) це оборотна дія, тож потрібен undo.
  it("logic-03: undo відновлює попередні спліти цього tx", () => {
    const prev = [
      { categoryId: "food", amount: 70 },
      { categoryId: "transport", amount: 10 },
    ];
    const other = [{ categoryId: "food", amount: 10 }];
    seedFinykCache({
      manualExpenses: [TX1],
      txSplits: { tx1: prev, "tx-existing": other },
    });
    const out = splitTransaction({
      name: "split_transaction",
      input: {
        tx_id: "tx1",
        parts: [
          { category_id: "food", amount: 50 },
          { category_id: "transport", amount: 30 },
        ],
      },
    });
    if (!isUndoable(out)) throw new Error("очікую { result, undo }");
    const after = mockWrite.mock.calls[0]![1] as Record<string, unknown>;
    expect(after["tx1"]).not.toEqual(prev);

    // Між дією й відкатом змінився сплід іншої операції: undo не має його
    // затерти, бо читає свіжий кеш і чіпає лише ключ tx1.
    const otherChanged = [{ categoryId: "transport", amount: 99 }];
    vi.clearAllMocks();
    seedFinykCache({ txSplits: { ...after, "tx-existing": otherChanged } });
    out.undo?.();
    expect(mockWrite).toHaveBeenCalledWith("finyk_tx_splits", {
      tx1: prev,
      "tx-existing": otherChanged,
    });
  });

  it("logic-03: undo прибирає ключ, якщо спліту до дії не було", () => {
    seedFinykCache({ manualExpenses: [TX1], txSplits: { "tx-existing": [] } });
    const out = splitTransaction({
      name: "split_transaction",
      input: {
        tx_id: "tx1",
        parts: [
          { category_id: "food", amount: 50 },
          { category_id: "transport", amount: 30 },
        ],
      },
    });
    if (!isUndoable(out)) throw new Error("очікую { result, undo }");
    const after = mockWrite.mock.calls[0]![1] as Record<string, unknown>;
    vi.clearAllMocks();
    seedFinykCache({ txSplits: after });
    out.undo?.();
    const restored = mockWrite.mock.calls[0]![1] as Record<string, unknown>;
    expect(restored).not.toHaveProperty("tx1");
    expect(restored).toHaveProperty("tx-existing");
  });
});

// ─── data-08: канонічний стан із SQLite, а не з kv ──────────────────────────

describe("data-08: ручні витрати з UI (kv порожній)", () => {
  it("deleteTransaction знаходить витрату, створену в UI", () => {
    localStorage.clear();
    seedFinykCache({
      manualExpenses: [{ id: "m_ui", amount: 70, date: "2026-04-22" }],
    });
    const out = deleteTransaction({
      name: "delete_transaction",
      input: { tx_id: "m_ui" },
    });
    expect(out).toContain("видалено");
    expect(mockWrite).toHaveBeenCalledWith("finyk_manual_expenses_v1", []);
  });

  it("createTransaction дописує до витрат з UI і не мутує кеш", () => {
    const uiRow = { id: "m_ui", amount: 70, date: "2026-04-22" };
    seedFinykCache({ manualExpenses: [uiRow] });
    createTransaction({
      name: "create_transaction",
      input: { amount: 20 },
    });
    const written = mockWrite.mock.calls[0]![1] as Array<{ id: string }>;
    expect(written.map((r) => r.id)).toEqual([
      expect.stringMatching(/^m_/),
      "m_ui",
    ]);
    expect(
      (getCachedFinykSqliteState().manualExpenses as Array<{ id: string }>).map(
        (r) => r.id,
      ),
    ).toEqual(["m_ui"]);
  });

  it("холодний кеш: чесна відповідь замість запису", () => {
    clearFinykSqliteCache();
    const outs = [
      createTransaction({
        name: "create_transaction",
        input: { amount: 20 },
      }),
      hideTransaction({ name: "hide_transaction", input: { tx_id: "tx1" } }),
      deleteTransaction({
        name: "delete_transaction",
        input: { tx_id: "m_1" },
      }),
      splitTransaction({
        name: "split_transaction",
        input: {
          tx_id: "tx1",
          parts: [
            { category_id: "food", amount: 1 },
            { category_id: "transport", amount: 1 },
          ],
        },
      }),
    ];
    for (const out of outs) expect(out).toContain("ще завантажуються");
    expect(mockWrite).not.toHaveBeenCalled();
  });
});
