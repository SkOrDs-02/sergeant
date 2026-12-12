// @vitest-environment jsdom
/**
 * Відключення Monobank і видалення історії (рішення власника 2026-11-29):
 * порядок викликів, часткова помилка, очищення дзеркала й кешів на
 * справжньому SQLite, «лишити» дзеркало не чіпає, 404 від старого сервера.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { apiQueryKeys } from "@sergeant/api-client/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { finykKeys } from "@shared/lib/api/queryKeys";

const api = vi.hoisted(() => ({
  disconnect: vi.fn(),
  deleteData: vi.fn(),
}));
vi.mock("@shared/api", () => ({ monoWebhookApi: api }));

const dbState = vi.hoisted(() => ({
  client: null as null | object,
  fail: false,
}));
vi.mock("../../../core/db/sqlite", () => ({
  getSqliteDb: async () => {
    if (dbState.fail) throw new Error("sqlite unavailable");
    return { migrationClient: () => dbState.client };
  },
}));

import {
  MonoFlowError,
  classifyMonoError,
  deleteMonoBankHistory,
  disconnectMonoBank,
  isForeignHistoryConflict,
  monoFlowErrorMessage,
  purgeLocalMonoMirror,
} from "./monoDisconnectFlow";
import { writeMonoAccounts, writeMonoTransactions } from "./monoMirror";
import {
  clearFinykMonoMirrorCache,
  getCachedFinykMonoMirrorState,
  refreshFinykMonoMirrorState,
} from "./monoMirrorReader";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "./sqliteWriter/__tests__/testSqlite";

const UID = "user-1";
const DELETE_OK = {
  ok: true,
  accountsDeleted: 1,
  transactionsDeleted: 2,
  jarsDeleted: 0,
};

let handle: TestSqliteHandle;
let queryClient: QueryClient;

function tx(id: string, time: number): Transaction {
  return {
    id,
    amount: -100,
    date: "2026-05-01",
    categoryId: "default",
    type: "expense",
    source: "mono",
    time,
    description: "Test",
    mcc: 0,
    accountId: "acc-1",
    manual: false,
    _source: "mono",
    _accountId: "acc-1",
    _manual: false,
  } as Transaction;
}

async function mirrorRows(table: string): Promise<number> {
  const rows = await handle.client.all<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`,
    [UID],
  );
  return Number(rows[0]?.n ?? 0);
}

beforeEach(async () => {
  vi.clearAllMocks();
  handle = await createTestSqlite();
  dbState.client = handle.client;
  dbState.fail = false;
  clearFinykMonoMirrorCache();
  queryClient = new QueryClient();
  queryClient.setQueryData(apiQueryKeys.me.current(), { user: { id: UID } });
  await writeMonoTransactions(handle.client, UID, [tx("a", 10), tx("b", 20)]);
  await writeMonoAccounts(handle.client, UID, [{ id: "acc-1" }]);
  await refreshFinykMonoMirrorState(handle.client, UID);
  queryClient.setQueryData(finykKeys.monoWebhookAccounts, [{ id: "acc-1" }]);
  queryClient.setQueryData(finykKeys.monoWebhookTransactions("x|y"), ["tx"]);
});

afterEach(() => {
  queryClient.clear();
  return handle.close();
});

describe("disconnectMonoBank («лишити історію»)", () => {
  it("відключає банк, чистить мережеві кеші, але дзеркало лишає", async () => {
    api.disconnect.mockResolvedValue({ ok: true });

    await disconnectMonoBank(queryClient);

    expect(api.disconnect).toHaveBeenCalledTimes(1);
    expect(api.deleteData).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(finykKeys.monoWebhookAccounts)).toBe(
      undefined,
    );
    expect(
      queryClient.getQueryData(finykKeys.monoWebhookTransactions("x|y")),
    ).toBe(undefined);
    expect(await mirrorRows("finyk_mono_transactions")).toBe(2);
    expect(await mirrorRows("finyk_mono_accounts")).toBe(1);
    expect(getCachedFinykMonoMirrorState().transactions).toHaveLength(2);
  });

  it("помилка disconnect: крок disconnect, кеші не чіпаються", async () => {
    api.disconnect.mockRejectedValue(
      Object.assign(new Error("boom"), { status: 500 }),
    );

    const error = await disconnectMonoBank(queryClient).catch((e) => e);

    expect(error).toBeInstanceOf(MonoFlowError);
    expect(error).toMatchObject({ step: "disconnect", kind: "other" });
    expect(queryClient.getQueryData(finykKeys.monoWebhookAccounts)).toEqual([
      { id: "acc-1" },
    ]);
    expect(monoFlowErrorMessage(error)).toBe(
      "Не вдалося відключити Monobank. Спробуй ще раз.",
    );
  });
});

describe("deleteMonoBankHistory («видалити операції банку»)", () => {
  it("порядок: disconnect, потім deleteData; після нього дзеркало і кеші порожні", async () => {
    const order: string[] = [];
    api.disconnect.mockImplementation(async () => {
      order.push("disconnect");
      return { ok: true };
    });
    api.deleteData.mockImplementation(async () => {
      order.push("deleteData");
      return DELETE_OK;
    });

    await disconnectMonoBank(queryClient);
    const result = await deleteMonoBankHistory(queryClient);

    expect(order).toEqual(["disconnect", "deleteData"]);
    expect(result).toEqual(DELETE_OK);
    expect(await mirrorRows("finyk_mono_transactions")).toBe(0);
    expect(await mirrorRows("finyk_mono_accounts")).toBe(0);
    expect(await mirrorRows("finyk_mono_account_snapshots")).toBe(0);
    expect(getCachedFinykMonoMirrorState().transactions).toEqual([]);
    expect(queryClient.getQueryData(finykKeys.monoWebhookAccounts)).toBe(
      undefined,
    );
  });

  it("часткова помилка: disconnect пройшов, deleteData впав, дзеркало ціле", async () => {
    api.disconnect.mockResolvedValue({ ok: true });
    api.deleteData.mockRejectedValue(
      Object.assign(new Error("boom"), { status: 500 }),
    );

    await disconnectMonoBank(queryClient);
    const error = await deleteMonoBankHistory(queryClient).catch((e) => e);

    expect(error).toMatchObject({ step: "delete", kind: "other" });
    expect(await mirrorRows("finyk_mono_transactions")).toBe(2);
    expect(getCachedFinykMonoMirrorState().transactions).toHaveLength(2);
    expect(monoFlowErrorMessage(error, { afterDisconnect: true })).toBe(
      "Банк відключено, але операції не видалено. Спробуй ще раз.",
    );
  });

  it("404/405 від старого сервера: «спробуй трохи пізніше», дзеркало ціле", async () => {
    api.deleteData.mockRejectedValue(
      Object.assign(new Error("Not Found"), { status: 404 }),
    );
    const notFound = await deleteMonoBankHistory(queryClient).catch((e) => e);
    expect(notFound).toMatchObject({ step: "delete", kind: "unsupported" });
    expect(monoFlowErrorMessage(notFound, { afterDisconnect: true })).toBe(
      "Видалення історії ще недоступне. Спробуй трохи пізніше.",
    );

    api.deleteData.mockRejectedValue(
      Object.assign(new Error("Method Not Allowed"), { status: 405 }),
    );
    const notAllowed = await deleteMonoBankHistory(queryClient).catch((e) => e);
    expect(notAllowed).toMatchObject({ kind: "unsupported" });
    expect(await mirrorRows("finyk_mono_transactions")).toBe(2);
  });

  it("збій SQLite після видалення на сервері не вважається помилкою, памʼять скинуто", async () => {
    api.deleteData.mockResolvedValue(DELETE_OK);
    dbState.fail = true;

    await expect(deleteMonoBankHistory(queryClient)).resolves.toEqual(
      DELETE_OK,
    );

    expect(getCachedFinykMonoMirrorState().transactions).toEqual([]);
  });
});

describe("purgeLocalMonoMirror (інший пристрій)", () => {
  it("чистить дзеркало користувача з кешу me і кеш у памʼяті", async () => {
    await purgeLocalMonoMirror(queryClient);

    expect(await mirrorRows("finyk_mono_transactions")).toBe(0);
    expect(getCachedFinykMonoMirrorState().transactions).toEqual([]);
  });
});

describe("classifyMonoError", () => {
  it("розрізняє коди", () => {
    expect(classifyMonoError({ status: 404 })).toBe("unsupported");
    expect(classifyMonoError({ status: 405 })).toBe("unsupported");
    expect(classifyMonoError({ status: 401 })).toBe("auth");
    expect(classifyMonoError({ status: 403 })).toBe("auth");
    expect(classifyMonoError({ status: 429 })).toBe("rate_limit");
    expect(
      classifyMonoError({
        status: 409,
        body: { code: "MONO_STILL_CONNECTED" },
      }),
    ).toBe("still_connected");
    expect(classifyMonoError(new Error("network"))).toBe("other");
    expect(classifyMonoError(null)).toBe("other");
  });

  it("isForeignHistoryConflict впізнає лише 409 із потрібним кодом", () => {
    expect(
      isForeignHistoryConflict({
        status: 409,
        body: { code: "MONO_HISTORY_FROM_OTHER_CLIENT" },
      }),
    ).toBe(true);
    expect(isForeignHistoryConflict({ status: 409, body: { code: "X" } })).toBe(
      false,
    );
    expect(
      isForeignHistoryConflict({
        status: 400,
        body: { code: "MONO_HISTORY_FROM_OTHER_CLIENT" },
      }),
    ).toBe(false);
  });
});
