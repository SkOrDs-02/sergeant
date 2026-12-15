// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { ApiError } from "@sergeant/api-client";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../../modules/finyk/lib/sqliteReader";
import type { ChatAction } from "./types";
import { onHubBus, type HubBusEvents } from "@shared/lib/modules/hubBus";

/**
 * data-23: `create_transaction` не має ховати відмову сервера (4xx) за
 * «сервер недоступний» і писати локально повз серверні межі. Локальний фолбек
 * лишається лише для мережі, таймаутів, 5xx і 401.
 */

const createManualExpense = vi.hoisted(() => vi.fn());
vi.mock("../../../shared/api", () => ({
  apiClient: { finyk: { createManualExpense } },
}));
vi.mock("./finykActions/dualWriteBridge", () => ({
  finykChatWrite: vi.fn(),
  finykChatMirrorManualExpenses: vi.fn(),
}));
vi.mock("../../../modules/finyk/lib/sqliteWriter", () => ({
  triggerHiddenTransactionSqliteMirror: vi.fn(),
  triggerManualExpenseDeleteSqliteMirror: vi.fn(),
}));

import { handleAsyncChatAction } from "./serverActions";
import { triggerManualExpenseDeleteSqliteMirror } from "../../../modules/finyk/lib/sqliteWriter";
import {
  finykChatMirrorManualExpenses,
  finykChatWrite,
} from "./finykActions/dualWriteBridge";

const mockWrite = vi.mocked(finykChatWrite);
const mockMirror = vi.mocked(finykChatMirrorManualExpenses);
let autoMarks: Array<HubBusEvents["routineAutoMark"]> = [];
let offAutoMark: () => void = () => {};

function httpError(status: number, error?: string): ApiError {
  return new ApiError({
    kind: "http",
    status,
    message: `HTTP ${status}`,
    url: "/api/finyk/manual-expenses",
    body: error ? { error, code: "VALIDATION" } : undefined,
  });
}

function networkError(): ApiError {
  return new ApiError({
    kind: "network",
    message: "Failed to fetch",
    url: "/api/finyk/manual-expenses",
  });
}

async function run(input: Record<string, unknown>): Promise<string> {
  const out = await handleAsyncChatAction({
    name: "create_transaction",
    input,
  } as unknown as ChatAction);
  if (out == null) throw new Error("handler returned undefined");
  return typeof out === "string" ? out : out.result;
}

beforeEach(() => {
  localStorage.clear();
  clearFinykSqliteCache();
  __setFinykSqliteStateCacheForTests({} as never);
  createManualExpense.mockReset();
  mockWrite.mockClear();
  mockWrite.mockResolvedValue(true);
  autoMarks = [];
  offAutoMark = onHubBus("routineAutoMark", (d) => autoMarks.push(d));
});
afterEach(() => {
  offAutoMark();
  localStorage.clear();
  clearFinykSqliteCache();
});

/** Дати мікрозадачам `.then` після запису відпрацювати. */
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("create_transaction · автовідмітка Рутини", () => {
  it("чекає на локальний запис перед підтвердженням витрати", async () => {
    let complete!: (ok: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      complete = resolve;
    });
    mockMirror.mockImplementationOnce(() => pending);
    createManualExpense.mockResolvedValueOnce({
      expense: { id: "e1", date: "2026-11-18" },
    });
    const result = run({ amount: 120, date: "2026-11-18" });
    await flush();
    expect(autoMarks).toEqual([]);
    complete(true);
    expect(await result).toContain("записано на сервері");
    expect(autoMarks).toHaveLength(1);
  });
  it("збій дзеркала після POST не створює повторну локальну витрату", async () => {
    mockMirror.mockRejectedValueOnce(new Error("local write failed"));
    createManualExpense.mockResolvedValueOnce({
      expense: { id: "e1", date: "2026-11-18" },
    });
    expect(await run({ amount: 120, date: "2026-11-18" })).toContain(
      "записано на сервері",
    );
    expect(createManualExpense).toHaveBeenCalledTimes(1);
    expect(mockWrite).not.toHaveBeenCalled();
  });
  it("витрата записана на сервері → одна подія finyk_expense", async () => {
    createManualExpense.mockResolvedValueOnce({
      expense: { id: "e1", date: "2026-11-18" },
    });
    const out = await run({ amount: 120, date: "2026-11-18" });
    await flush();
    expect(out).toContain("записано на сервері");
    expect(autoMarks).toEqual([
      { source: "finyk_expense", dayKey: "2026-11-18" },
    ]);
  });

  it("сервер недоступний, записано локально → одна подія", async () => {
    createManualExpense.mockRejectedValueOnce(networkError());
    await run({ amount: 120, date: "2026-11-18" });
    await flush();
    expect(autoMarks).toEqual([
      { source: "finyk_expense", dayKey: "2026-11-18" },
    ]);
  });

  it("відмова сервера 4xx → без події", async () => {
    createManualExpense.mockRejectedValueOnce(httpError(400));
    await run({ amount: 120 });
    await flush();
    expect(autoMarks).toEqual([]);
  });

  it("дохід → без події", async () => {
    await run({ type: "income", amount: 5000 });
    await flush();
    expect(autoMarks).toEqual([]);
  });
});

describe("create_transaction · undo серверного шляху", () => {
  it("витрата на сервері повертає undo, що прибирає саме цей запис", async () => {
    createManualExpense.mockResolvedValueOnce({
      expense: { id: "srv-1", date: "2026-11-18" },
    });
    const out = await handleAsyncChatAction({
      name: "create_transaction",
      input: { amount: 80, description: "хліб" },
    } as unknown as ChatAction);
    if (out == null || typeof out === "string") {
      throw new Error("очікував результат з undo");
    }
    expect(out.result).toContain("записано на сервері");
    expect(typeof out.undo).toBe("function");
    out.undo?.();
    expect(
      vi.mocked(triggerManualExpenseDeleteSqliteMirror),
    ).toHaveBeenCalledWith("srv-1");
  });
});

describe("create_transaction · відмова сервера 4xx", () => {
  it("400 VALIDATION → текст відмови, без локального запису і без «сервер недоступний»", async () => {
    createManualExpense.mockRejectedValueOnce(
      httpError(400, "amount: Too big: expected number to be <=1000000000"),
    );
    const out = await run({ amount: 500, category: "food" });
    expect(out).toContain("Сервер відхилив витрату");
    expect(out).toContain("amount: Too big");
    expect(out).toContain("Нічого не записано");
    expect(out).not.toContain("сервер недоступний");
    expect(mockWrite).not.toHaveBeenCalled();
    expect(createManualExpense).toHaveBeenCalledTimes(1);
  });

  it("422 без тіла → відмова з HTTP-статусом, без локального запису", async () => {
    createManualExpense.mockRejectedValueOnce(httpError(422));
    const out = await run({ amount: 500 });
    expect(out).toContain("HTTP 422");
    expect(out).toContain("виправ дані");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("429 → відмова без поради правити дані, без локального запису", async () => {
    createManualExpense.mockRejectedValueOnce(httpError(429));
    const out = await run({ amount: 500 });
    expect(out).toContain("Сервер відхилив витрату");
    expect(out).toContain("забагато запитів");
    expect(out).not.toContain("виправ дані");
    expect(mockWrite).not.toHaveBeenCalled();
  });
});

describe("create_transaction · локальний фолбек лишається", () => {
  it.each([
    ["мережева помилка", networkError()],
    ["5xx", httpError(503)],
    ["401", httpError(401)],
    ["не-ApiError", new TypeError("boom")],
  ])("%s → запис локально з поясненням", async (_name, err) => {
    createManualExpense.mockRejectedValueOnce(err);
    const out = await run({ amount: 120, description: "кава" });
    expect(out).toContain("сервер недоступний, записано лише локально");
    expect(mockWrite).toHaveBeenCalledTimes(1);
  });
});

describe("create_transaction · межі до запиту", () => {
  it("expense 20 000 000 → відмова, сервер не кличемо, нічого не пишемо", async () => {
    const out = await run({ amount: 20_000_000, category: "food" });
    expect(out).toContain("завелика");
    expect(createManualExpense).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("income 20 000 000 → відмова, нічого не пишемо", async () => {
    const out = await run({ type: "income", amount: 20_000_000 });
    expect(out).toContain("завелика");
    expect(createManualExpense).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("опис 600 символів → відмова", async () => {
    const out = await run({ amount: 10, description: "x".repeat(600) });
    expect(out).toContain("Опис задовгий");
    expect(createManualExpense).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("дата 2150-01-01 → відмова", async () => {
    const out = await run({ amount: 10, date: "2150-01-01" });
    expect(out).toContain("Дата поза допустимим діапазоном");
    expect(createManualExpense).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("income у межах → локальний запис", async () => {
    const out = await run({ type: "income", amount: 20_000 });
    expect(out).toContain("Дохід");
    expect(mockWrite).toHaveBeenCalledTimes(1);
  });
});

describe("create_transaction · час запису (prod-2026-11-30: «00:00»)", () => {
  // 09:15 UTC = 11:15 за Києвом; сервер на «сьогодні» віддає голий день.
  const NOW = new Date("2026-11-30T09:15:00.000Z");
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    mockMirror.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function mirroredDate(): string | undefined {
    const next = mockMirror.mock.calls[0]?.[1] as
      Array<{ date: string; time: number }> | undefined;
    return next?.[0]?.date;
  }

  it("без дати від моделі → мить запису, а не київська північ дня з сервера", async () => {
    createManualExpense.mockResolvedValueOnce({
      expense: { id: "5c47e0d2-uuid", date: "2026-11-30" },
    });
    const out = await run({ amount: 50, description: "кава" });
    expect(mirroredDate()).toBe(NOW.toISOString());
    // Ручний запис із серверним UUID: модель має знати, що його видаляють.
    expect(out).toContain("(id:5c47e0d2-uuid) (для моделі:");
    expect(out).toContain("delete_transaction");
  });

  it("сьогоднішній день від моделі → мить запису", async () => {
    createManualExpense.mockResolvedValueOnce({
      expense: { id: "e2", date: "2026-11-30" },
    });
    await run({ amount: 50, date: "2026-11-30" });
    expect(mirroredDate()).toBe(NOW.toISOString());
  });

  it("день із часом → на сервер лише день, у запис названий час", async () => {
    createManualExpense.mockResolvedValueOnce({
      expense: { id: "e3", date: "2026-11-29" },
    });
    await run({ amount: 50, date: "2026-11-29T08:30" });
    expect(createManualExpense).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-11-29" }),
    );
    expect(mirroredDate()).toBe(new Date(2026, 10, 29, 8, 30).toISOString());
  });
});
