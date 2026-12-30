import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  txSourceOf,
  toIsoDay,
  toDisplayAmount,
  changeCategory,
  batchCategorize,
  findTransaction,
} from "./search";
import type { FinykSearchTx } from "./search";
import type { ChatActionUndoableResult } from "../types";

// Heavy IO deps — mocked so pure helpers can be imported. Канонічний стан
// (data-08) — це кеш SQLite: `cacheState` — змінний фікстюр, який віддає
// мок `getCachedFinykSqliteState`, а мок `finykChatWrite` пише назад у нього
// (read-after-write для undo-тестів нижче).
const cacheState = vi.hoisted(() => ({
  refreshedAt: "2026-01-01T00:00:00.000Z" as string | null,
  manualExpenses: [] as unknown[],
  txCategories: {} as Record<string, string>,
  hiddenTransactions: [] as string[],
  customCategories: [] as unknown[],
}));
vi.mock("./dualWriteBridge", () => ({ finykChatWrite: vi.fn() }));
vi.mock("../../../../modules/finyk/utils", () => ({
  resolveExpenseCategoryMeta: vi.fn(() => ({ label: "Інше", emoji: "🔹" })),
}));
vi.mock("../../../../modules/finyk/lib/sqliteReader", () => ({
  getCachedFinykSqliteState: vi.fn(() => cacheState),
}));
// `changeCategory` guards against hallucinated ids via `entityLookup`
// (same guard as `hideTransaction`/`splitTransaction` in
// `transactions.test.ts`) — override only the existence checks so the
// happy-path tests below don't need real SQLite/Mono state.
vi.mock("./entityLookup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./entityLookup")>()),
  finykTransactionExists: vi.fn(() => true),
  finykCategoryExists: vi.fn(() => true),
}));

import { finykChatWrite } from "./dualWriteBridge";

const mockWrite = vi.mocked(finykChatWrite);

function isUndoable(
  out: ReturnType<typeof changeCategory>,
): out is ChatActionUndoableResult {
  return typeof out === "object" && out !== null && "undo" in out;
}

beforeEach(() => {
  vi.clearAllMocks();
  cacheState.refreshedAt = "2026-01-01T00:00:00.000Z";
  cacheState.manualExpenses = [];
  cacheState.txCategories = {};
  // Read-after-write: `changeCategory`'s `undo` re-reads `txCategories` з
  // кешу, тож змокана запис мусить лягти назад у той самий фікстюр —
  // інакше undo завжди бачив би стан до мутації.
  mockWrite.mockImplementation((key: string, value: unknown) => {
    if (key === "finyk_tx_cats") {
      cacheState.txCategories = value as Record<string, string>;
    }
    if (key === "finyk_manual_expenses_v1") {
      cacheState.manualExpenses = value as unknown[];
    }
    return Promise.resolve(true);
  });
});

afterEach(() => {
  cacheState.txCategories = {};
});

// --- txSourceOf ---

describe("txSourceOf", () => {
  it("returns source tag when present", () => {
    const tx: FinykSearchTx = {
      id: "1",
      date: "2026-01-01",
      amount: 100,
      description: "",
      source: "manual",
    };
    expect(txSourceOf(tx)).toBe("manual");
  });

  it("prefers source tag over type field", () => {
    const tx: FinykSearchTx = {
      id: "1",
      date: "2026-01-01",
      amount: 100,
      description: "",
      source: "bank",
      type: "income",
    };
    expect(txSourceOf(tx)).toBe("bank");
  });

  it("falls back to manual when type is income", () => {
    const tx: FinykSearchTx = {
      id: "1",
      date: "2026-01-01",
      amount: 100,
      description: "",
      type: "income",
    };
    expect(txSourceOf(tx)).toBe("manual");
  });

  it("falls back to manual when type is expense", () => {
    const tx: FinykSearchTx = {
      id: "1",
      date: "2026-01-01",
      amount: -50,
      description: "",
      type: "expense",
    };
    expect(txSourceOf(tx)).toBe("manual");
  });

  it("falls back to bank when no source tag and type is neither income nor expense", () => {
    const tx: FinykSearchTx = {
      id: "1",
      date: "2026-01-01",
      amount: 100,
      description: "",
    };
    expect(txSourceOf(tx)).toBe("bank");
  });
});

// --- toIsoDay ---

describe("toIsoDay", () => {
  it("returns the Kyiv day of a midday ISO instant", () => {
    expect(toIsoDay("2026-06-15T12:00:00Z")).toBe("2026-06-15");
  });

  // Ручна витрата зберігає UTC-мить; день-ключ мусить бути київським, як у
  // списку Операцій, а не UTC-префіксом рядка.
  it("bv-chat-search-date: UTC-мить після київської опівночі (зима, UTC+2) дає київський день", () => {
    expect(toIsoDay("2026-11-22T23:52:01Z")).toBe("2026-11-23");
    expect(toIsoDay("2026-11-22T22:00:00Z")).toBe("2026-11-23");
    expect(toIsoDay("2026-11-22T21:59:59Z")).toBe("2026-11-22");
  });

  it("bv-chat-search-date: літній час (UTC+3) зсуває межу доби на 21:00 UTC", () => {
    expect(toIsoDay("2026-06-15T21:00:00Z")).toBe("2026-06-16");
    expect(toIsoDay("2026-06-15T20:59:59Z")).toBe("2026-06-15");
  });

  it("bv-chat-search-date: доби переходу на літній і зимовий час", () => {
    // 2026-03-29: о 01:00 UTC Київ переходить з UTC+2 на UTC+3.
    expect(toIsoDay("2026-03-28T22:30:00Z")).toBe("2026-03-29");
    expect(toIsoDay("2026-03-29T21:00:00Z")).toBe("2026-03-30");
    // 2026-10-25: о 01:00 UTC Київ повертається з UTC+3 на UTC+2.
    expect(toIsoDay("2026-10-24T21:30:00Z")).toBe("2026-10-25");
    expect(toIsoDay("2026-10-25T21:59:00Z")).toBe("2026-10-25");
    expect(toIsoDay("2026-10-25T22:00:00Z")).toBe("2026-10-26");
  });

  it("returns a bare YYYY-MM-DD unchanged", () => {
    expect(toIsoDay("2026-06-15")).toBe("2026-06-15");
  });

  it("converts a millisecond timestamp (>10^10)", () => {
    const ms = new Date("2026-06-15T00:00:00Z").getTime(); // ~1750118400000
    const result = toIsoDay(ms);
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("converts a second timestamp (<10^10) by multiplying by 1000", () => {
    const sec = Math.floor(new Date("2026-06-15T00:00:00Z").getTime() / 1000);
    const result = toIsoDay(sec);
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("returns empty string for non-finite number", () => {
    expect(toIsoDay(NaN)).toBe("");
    expect(toIsoDay(Infinity)).toBe("");
  });

  it("returns empty string for null", () => {
    expect(toIsoDay(null)).toBe("");
  });

  it("returns empty string for object", () => {
    expect(toIsoDay({})).toBe("");
  });

  it("returns empty string for non-date string", () => {
    expect(toIsoDay("hello")).toBe("");
  });
});

// --- toDisplayAmount ---

describe("toDisplayAmount", () => {
  it("returns absolute amount for manual source (no division)", () => {
    const tx: FinykSearchTx = {
      id: "1",
      date: "2026-01-01",
      amount: -150,
      description: "",
    };
    expect(toDisplayAmount(tx, "manual")).toBe(150);
  });

  it("divides by 100 for bank source (kopiykas → hryvnias)", () => {
    const tx: FinykSearchTx = {
      id: "1",
      date: "2026-01-01",
      amount: 15000,
      description: "",
    };
    expect(toDisplayAmount(tx, "bank")).toBe(150);
  });

  it("returns 0 for NaN amount", () => {
    const tx: FinykSearchTx = {
      id: "1",
      date: "2026-01-01",
      amount: NaN,
      description: "",
    };
    expect(toDisplayAmount(tx, "manual")).toBe(0);
  });

  it("handles zero amount", () => {
    const tx: FinykSearchTx = {
      id: "1",
      date: "2026-01-01",
      amount: 0,
      description: "",
    };
    expect(toDisplayAmount(tx, "bank")).toBe(0);
  });

  it("returns absolute value for negative bank amount", () => {
    const tx: FinykSearchTx = {
      id: "1",
      date: "2026-01-01",
      amount: -5000,
      description: "",
    };
    expect(toDisplayAmount(tx, "bank")).toBe(50);
  });
});

// --- changeCategory (B39: reversible overwrite, canon hub-coach §8) ---

describe("changeCategory", () => {
  it("B39: classified reversible — returns undo, not a bare success string", () => {
    // Before the fix, `change_category` had no entry in `TOOL_RISK` at
    // all (neither destructive-with-confirm nor reversible-with-undo): a
    // silent overwrite. It's `reversible` now — a working `undo`, no
    // blocking modal.
    const out = changeCategory({
      name: "change_category",
      input: { tx_id: "m_1", category_id: "food" },
    });
    expect(isUndoable(out)).toBe(true);
  });

  it("writes the new category mapping", () => {
    const out = changeCategory({
      name: "change_category",
      input: { tx_id: "m_1", category_id: "food" },
    });
    expect(isUndoable(out)).toBe(true);
    expect(mockWrite).toHaveBeenCalledWith(
      "finyk_tx_cats",
      expect.objectContaining({ m_1: "food" }),
    );
  });

  it("undo restores the PREVIOUS category override", () => {
    cacheState.txCategories = { m_1: "transport" };
    const out = changeCategory({
      name: "change_category",
      input: { tx_id: "m_1", category_id: "food" },
    });
    if (!isUndoable(out)) throw new Error("expected an undoable result");
    expect(cacheState.txCategories).toEqual({ m_1: "food" });

    out.undo?.();

    expect(cacheState.txCategories).toEqual({ m_1: "transport" });
  });

  it("undo on a transaction with NO prior override removes the key entirely", () => {
    // The transaction's category came from the base categorisation rules
    // (no entry in `finyk_tx_cats`) — undo must not invent a mapping to
    // `undefined`, it must leave the map exactly as it was: absent.
    cacheState.txCategories = {};
    const out = changeCategory({
      name: "change_category",
      input: { tx_id: "m_1", category_id: "food" },
    });
    if (!isUndoable(out)) throw new Error("expected an undoable result");
    expect(cacheState.txCategories).toEqual({ m_1: "food" });

    out.undo?.();

    expect(cacheState.txCategories).toEqual({});
  });

  it("undo doesn't disturb OTHER transactions' overrides", () => {
    cacheState.txCategories = { m_1: "transport", m_2: "housing" };
    const out = changeCategory({
      name: "change_category",
      input: { tx_id: "m_1", category_id: "food" },
    });
    if (!isUndoable(out)) throw new Error("expected an undoable result");

    out.undo?.();

    expect(cacheState.txCategories).toEqual({
      m_1: "transport",
      m_2: "housing",
    });
  });
});

// --- data-08: канонічний стан із SQLite, а не з kv ---

describe("data-08: категорії операцій з SQLite-кешу", () => {
  it("changeCategory будує next від override-ів з UI і не стирає їх", () => {
    // kv (localStorage) порожній: override-и живуть лише в кеші SQLite.
    cacheState.txCategories = { m_other: "housing" };
    changeCategory({
      name: "change_category",
      input: { tx_id: "m_1", category_id: "food" },
    });
    expect(mockWrite).toHaveBeenCalledWith("finyk_tx_cats", {
      m_other: "housing",
      m_1: "food",
    });
  });

  it("batchCategorize (dry_run=false) міняє поле ручного запису і не чіпає override-и з UI", () => {
    cacheState.txCategories = { m_other: "housing" };
    cacheState.manualExpenses = [
      { id: "m_1", date: "2026-04-22", description: "АТБ", amount: 10 },
    ];
    batchCategorize({
      name: "batch_categorize",
      input: { pattern: "АТБ", category_id: "food", dry_run: false },
    });
    expect(cacheState.manualExpenses).toEqual([
      expect.objectContaining({ id: "m_1", category: "food" }),
    ]);
    expect(cacheState.txCategories).toEqual({ m_other: "housing" });
  });

  it("холодний кеш: чесна відповідь замість запису", () => {
    cacheState.refreshedAt = null;
    const a = changeCategory({
      name: "change_category",
      input: { tx_id: "m_1", category_id: "food" },
    });
    const b = batchCategorize({
      name: "batch_categorize",
      input: { pattern: "АТБ", category_id: "food", dry_run: false },
    });
    expect(a).toContain("ще завантажуються");
    expect(b).toContain("ще завантажуються");
    expect(mockWrite).not.toHaveBeenCalled();
  });
});

// --- bv-chat-category: ручний запис міняє власне поле, а не override ---

describe("bv-chat-category: категорія ручного запису", () => {
  const coffee = {
    id: "mx_coffee",
    date: "2026-11-20",
    description: "Кава",
    amount: 60,
    category: "other",
    kind: "expense",
  };

  it("change_category пише category у запис, а не override під сирим id", () => {
    cacheState.manualExpenses = [{ ...coffee }];
    const out = changeCategory({
      name: "change_category",
      input: { tx_id: "mx_coffee", category_id: "restaurant" },
    });
    expect(isUndoable(out)).toBe(true);
    expect(cacheState.manualExpenses).toEqual([
      expect.objectContaining({ id: "mx_coffee", category: "restaurant" }),
    ]);
    // Override під сирим id жоден екран не читає: його бути не мусить.
    expect(cacheState.txCategories).toEqual({});
    expect(mockWrite).not.toHaveBeenCalledWith(
      "finyk_tx_cats",
      expect.anything(),
    );
  });

  it("знімає override-и обох форм id, які перебили б нову категорію", () => {
    cacheState.manualExpenses = [{ ...coffee }];
    cacheState.txCategories = {
      mx_coffee: "transport",
      manual_mx_coffee: "health",
      bank_1: "food",
    };
    changeCategory({
      name: "change_category",
      input: { tx_id: "mx_coffee", category_id: "restaurant" },
    });
    expect(cacheState.txCategories).toEqual({ bank_1: "food" });
  });

  it("undo повертає категорію запису і зняті override-и", () => {
    cacheState.manualExpenses = [{ ...coffee }];
    cacheState.txCategories = { manual_mx_coffee: "health" };
    const out = changeCategory({
      name: "change_category",
      input: { tx_id: "mx_coffee", category_id: "restaurant" },
    });
    if (!isUndoable(out)) throw new Error("expected an undoable result");
    out.undo?.();
    expect(cacheState.manualExpenses).toEqual([
      expect.objectContaining({ id: "mx_coffee", category: "other" }),
    ]);
    expect(cacheState.txCategories).toEqual({ manual_mx_coffee: "health" });
  });

  it("приймає й id у формі списку Операцій (manual_<id>)", () => {
    cacheState.manualExpenses = [{ ...coffee }];
    changeCategory({
      name: "change_category",
      input: { tx_id: "manual_mx_coffee", category_id: "restaurant" },
    });
    expect(cacheState.manualExpenses).toEqual([
      expect.objectContaining({ id: "mx_coffee", category: "restaurant" }),
    ]);
  });

  it("batch_categorize: ручні в запис, банківські в override", () => {
    cacheState.manualExpenses = [{ ...coffee }];
    cacheState.txCategories = {};
    // Банківських рядків у моку дзеркала немає; перевіряємо, що ручний
    // рядок не потрапив у мапу override-ів.
    batchCategorize({
      name: "batch_categorize",
      input: { pattern: "Кава", category_id: "restaurant", dry_run: false },
    });
    expect(cacheState.manualExpenses).toEqual([
      expect.objectContaining({ id: "mx_coffee", category: "restaurant" }),
    ]);
    expect(cacheState.txCategories).toEqual({});
  });
});

describe("bv-chat-search-date: find_transaction рахує день ручної витрати за Києвом", () => {
  beforeEach(() => {
    // 01:52 23 листопада за Києвом; список Операцій показує її в «Сьогодні».
    cacheState.manualExpenses = [
      {
        id: "m_night",
        date: "2026-11-22T23:52:01Z",
        description: "Нічна аптека",
        amount: 120,
        type: "expense",
      },
    ];
  });

  it("віддає київську дату у виводі", () => {
    const out = findTransaction({
      name: "find_transaction",
      input: { query: "аптека" },
    });
    expect(out).toContain("m_night: 2026-11-23");
  });

  it("фільтр дат звіряє київський день, а не UTC-префікс", () => {
    const today = findTransaction({
      name: "find_transaction",
      input: { date_from: "2026-11-23", date_to: "2026-11-23" },
    });
    expect(today).toContain("m_night");
    const yesterday = findTransaction({
      name: "find_transaction",
      input: { date_from: "2026-11-22", date_to: "2026-11-22" },
    });
    expect(yesterday).toBe("Операцій за цими фільтрами не знайдено.");
  });
});

describe("find_transaction позначає ручні записи (prod-2026-11-30, P7c)", () => {
  it("ручний запис із серверним UUID несе «вручну», id лишається першим", () => {
    // Витрата з чату має серверний UUID, без префікса `m_`; без позначки
    // модель приймала її за банківську і ховала замість видалити.
    cacheState.manualExpenses = [
      {
        id: "5c47e0d2-1111-4a2b-9c3d-0123456789ab",
        date: "2026-11-30T09:15:00Z",
        description: "кава",
        amount: 50,
        type: "expense",
      },
    ];
    const out = findTransaction({
      name: "find_transaction",
      input: { query: "кава" },
    });
    expect(out).toBe(
      "Знайдено 1 операц.: 5c47e0d2-1111-4a2b-9c3d-0123456789ab: 2026-11-30 · 50 грн · кава · вручну",
    );
  });
});

describe("сума на межі допуску у Фініку", () => {
  beforeEach(() => {
    cacheState.manualExpenses = [
      { id: "m_edge", date: "2026-04-10", description: "Кава", amount: 100.01 },
      { id: "m_far", date: "2026-04-10", description: "Кава", amount: 100.02 },
    ];
  });

  it("find_transaction включає операцію рівно за копійку", () => {
    const out = findTransaction({
      name: "find_transaction",
      input: { amount: 100 },
    });
    expect(out).toContain("m_edge:");
    expect(out).not.toContain("m_far:");
  });

  it("find_transaction враховує введену частку копійки", () => {
    const out = findTransaction({
      name: "find_transaction",
      input: { amount: 100.0101, amount_tolerance: 0.0002 },
    });
    expect(out).toContain("m_edge:");
    expect(out).not.toContain("m_far:");
  });

  it("dry-run перекатегоризації показує той самий граничний збіг", () => {
    const out = batchCategorize({
      name: "batch_categorize",
      input: { pattern: "Кава", category_id: "food", amount: 100 },
    });
    expect(out).toContain("Dry-run: 1 операц.");
    expect(out).toContain("m_edge:");
    expect(out).not.toContain("m_far:");
    expect(mockWrite).not.toHaveBeenCalled();
  });
});
