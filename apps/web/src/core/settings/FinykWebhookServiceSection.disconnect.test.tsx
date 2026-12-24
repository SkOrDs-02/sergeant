// @vitest-environment jsdom
/**
 * Відключення Monobank з вибором долі даних (рішення власника 2026-11-29):
 * «Лишити історію» (типово) або «Видалити операції банку». Порядок
 * disconnect → deleteData, часткова помилка з повтором, очищення дзеркала
 * й кешів, окремий рядок «Лишилась історія Monobank», 409 при підключенні,
 * 404 від старого сервера.
 */
import { expandAllCollapsedSections } from "../../test/helpers/collapsibleSection";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { apiQueryKeys } from "@sergeant/api-client/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { finykKeys } from "@shared/lib/api/queryKeys";
import { ToastProvider } from "@shared/hooks/useToast";

const api = vi.hoisted(() => ({
  syncState: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  deleteData: vi.fn(),
  backfill: vi.fn(),
  backfillProgress: vi.fn(),
}));
vi.mock("@shared/api", () => ({
  monoWebhookApi: api,
  isApiError: () => false,
}));

const dbState = vi.hoisted(() => ({ client: null as null | object }));
vi.mock("../db/sqlite", () => ({
  getSqliteDb: async () => ({ migrationClient: () => dbState.client }),
}));

import { FinykWebhookServiceSection } from "./FinykWebhookServiceSection";
import {
  writeMonoAccounts,
  writeMonoTransactions,
} from "@finyk/lib/monoMirror";
import {
  clearFinykMonoMirrorCache,
  getCachedFinykMonoMirrorState,
  refreshFinykMonoMirrorState,
} from "@finyk/lib/monoMirrorReader";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "@finyk/lib/sqliteWriter/__tests__/testSqlite";

const UID = "user-1";
const LAST_TX_SECONDS = Date.UTC(2026, 5, 10, 12, 0, 0) / 1000;

const ACTIVE = {
  status: "active",
  webhookActive: true,
  lastEventAt: null,
  lastBackfillAt: null,
  accountsCount: 1,
};
const DISCONNECTED = {
  status: "disconnected",
  webhookActive: false,
  lastEventAt: null,
  lastBackfillAt: null,
  accountsCount: 0,
};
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
    date: "2026-06-10",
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

async function mirrorTxCount(): Promise<number> {
  const rows = await handle.client.all<{ n: number }>(
    "SELECT COUNT(*) AS n FROM finyk_mono_transactions WHERE user_id = ?",
    [UID],
  );
  return Number(rows[0]?.n ?? 0);
}

function renderSection() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
  const view = render(<FinykWebhookServiceSection inView />, { wrapper });
  expandAllCollapsedSections(view.container);
  return view;
}

async function openDisconnectDialog() {
  fireEvent.click(
    await screen.findByRole("button", { name: "Відключити Monobank" }),
  );
  return screen.findByRole("dialog");
}

beforeEach(async () => {
  vi.clearAllMocks();
  api.backfillProgress.mockResolvedValue({
    status: "idle",
    accountsProcessed: 0,
    accountsTotal: 0,
    startedAt: null,
    finishedAt: null,
  });
  handle = await createTestSqlite();
  dbState.client = handle.client;
  clearFinykMonoMirrorCache();
  await writeMonoTransactions(handle.client, UID, [
    tx("a", LAST_TX_SECONDS - 100),
    tx("b", LAST_TX_SECONDS),
  ]);
  await writeMonoAccounts(handle.client, UID, [{ id: "acc-1" }]);
  await refreshFinykMonoMirrorState(handle.client, UID);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(apiQueryKeys.me.current(), { user: { id: UID } });
});

afterEach(async () => {
  cleanup();
  queryClient.clear();
  clearFinykMonoMirrorCache();
  await handle.close();
});

describe("діалог відключення", () => {
  it("«Лишити історію»: лише disconnect, дзеркало лишається, діалог закривається", async () => {
    api.syncState.mockResolvedValue(ACTIVE);
    api.disconnect.mockResolvedValue({ ok: true });
    renderSection();

    const dialog = await openDisconnectDialog();
    expect(within(dialog).getByText("Відключення Monobank")).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Лишити історію" }),
    );

    await waitFor(() => expect(api.disconnect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.deleteData).not.toHaveBeenCalled();
    expect(await mirrorTxCount()).toBe(2);
    expect(getCachedFinykMonoMirrorState().transactions).toHaveLength(2);
  });

  it("«Видалити операції банку»: disconnect, потім deleteData, дзеркало і кеші порожні", async () => {
    api.syncState.mockResolvedValue(ACTIVE);
    const order: string[] = [];
    api.disconnect.mockImplementation(async () => {
      order.push("disconnect");
      return { ok: true };
    });
    api.deleteData.mockImplementation(async () => {
      order.push("deleteData");
      return DELETE_OK;
    });
    queryClient.setQueryData(finykKeys.monoWebhookTransactions("a|b"), ["tx"]);
    renderSection();

    const dialog = await openDisconnectDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Видалити операції банку" }),
    );

    await waitFor(() => expect(api.deleteData).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(order).toEqual(["disconnect", "deleteData"]);
    expect(await mirrorTxCount()).toBe(0);
    expect(getCachedFinykMonoMirrorState().transactions).toEqual([]);
    expect(
      queryClient.getQueryData(finykKeys.monoWebhookTransactions("a|b")),
    ).toBeUndefined();
  });

  it("disconnect пройшов, deleteData впав: видно, що банк відключено, повтор лише видалення", async () => {
    api.syncState.mockResolvedValue(ACTIVE);
    api.disconnect.mockResolvedValue({ ok: true });
    api.deleteData
      .mockRejectedValueOnce(Object.assign(new Error("boom"), { status: 500 }))
      .mockResolvedValueOnce(DELETE_OK);
    renderSection();

    const dialog = await openDisconnectDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Видалити операції банку" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Банк відключено, але операції не видалено. Спробуй ще раз.",
    );
    expect(await mirrorTxCount()).toBe(2);

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Спробувати ще раз" }),
    );

    await waitFor(() => expect(api.deleteData).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Повтор не відключає вдруге.
    expect(api.disconnect).toHaveBeenCalledTimes(1);
    expect(await mirrorTxCount()).toBe(0);
  });

  it("404 від старого сервера: «Спробуй трохи пізніше», відключення не ламається", async () => {
    api.syncState.mockResolvedValue(ACTIVE);
    api.disconnect.mockResolvedValue({ ok: true });
    api.deleteData.mockRejectedValue(
      Object.assign(new Error("Not Found"), { status: 404 }),
    );
    renderSection();

    const dialog = await openDisconnectDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Видалити операції банку" }),
    );

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(
      "Видалення історії ще недоступне. Спробуй трохи пізніше.",
    );
    expect(alert).toHaveTextContent("Банк відключено, операції лишились.");
    expect(api.disconnect).toHaveBeenCalledTimes(1);
    expect(await mirrorTxCount()).toBe(2);
  });
});

describe("банк відключено, історія лишилась", () => {
  it("показує «Банк відключено · дані станом на <дата останньої операції>»", async () => {
    api.syncState.mockResolvedValue(DISCONNECTED);
    renderSection();

    expect(
      await screen.findByText(
        /Банк відключено · дані станом на 10 червня 2026/,
      ),
    ).toBeInTheDocument();
    // hasStoredHistory невідомий (старий сервер): кнопки видалення немає.
    expect(
      screen.queryByRole("button", { name: "Видалити історію банку" }),
    ).toBeNull();
  });

  it("hasStoredHistory === true: рядок «Лишилась історія Monobank» і видалення без нового disconnect", async () => {
    api.syncState.mockResolvedValue({
      ...DISCONNECTED,
      hasStoredHistory: true,
    });
    api.deleteData.mockResolvedValue(DELETE_OK);
    renderSection();

    expect(await screen.findByText("Лишилась історія Monobank")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Видалити історію банку" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("Видалення історії Monobank"),
    ).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Видалити операції банку" }),
    );

    await waitFor(() => expect(api.deleteData).toHaveBeenCalledTimes(1));
    expect(api.disconnect).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await mirrorTxCount()).toBe(0);
  });

  it("hasStoredHistory === false: порожній стан, без рядка про історію", async () => {
    api.syncState.mockResolvedValue({
      ...DISCONNECTED,
      hasStoredHistory: false,
    });
    renderSection();

    await screen.findByPlaceholderText("Токен Monobank API");
    expect(screen.queryByText("Лишилась історія Monobank")).toBeNull();
    expect(screen.queryByText(/Банк відключено · дані станом на/)).toBeNull();
  });
});

describe("підключення: 409 MONO_HISTORY_FROM_OTHER_CLIENT", () => {
  it("пояснення → «Видалити стару історію і підключити» → deleteData → повторний connect з тим самим токеном", async () => {
    api.syncState.mockResolvedValue({
      ...DISCONNECTED,
      hasStoredHistory: false,
    });
    api.connect
      .mockRejectedValueOnce(
        Object.assign(new Error("conflict"), {
          status: 409,
          body: { code: "MONO_HISTORY_FROM_OTHER_CLIENT" },
        }),
      )
      .mockResolvedValueOnce({ status: "active", accountsCount: 1 });
    api.deleteData.mockResolvedValue(DELETE_OK);
    renderSection();

    fireEvent.change(await screen.findByPlaceholderText("Токен Monobank API"), {
      target: { value: "tok-12345678901" },
    });
    fireEvent.click(screen.getByText("Підключити Monobank"));

    expect(
      await screen.findByText("На акаунті лишилась стара історія Monobank"),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Видалити стару історію і підключити",
      }),
    );

    await waitFor(() => expect(api.connect).toHaveBeenCalledTimes(2));
    expect(api.deleteData).toHaveBeenCalledTimes(1);
    expect(api.connect.mock.calls[1]?.[0]).toBe("tok-12345678901");
    expect(api.deleteData.mock.invocationCallOrder[0]).toBeLessThan(
      api.connect.mock.invocationCallOrder[1] ?? 0,
    );
    await waitFor(() =>
      expect(
        screen.queryByText("На акаунті лишилась стара історія Monobank"),
      ).toBeNull(),
    );
  });

  it("«Скасувати» ховає пояснення без видалення", async () => {
    api.syncState.mockResolvedValue({
      ...DISCONNECTED,
      hasStoredHistory: false,
    });
    api.connect.mockRejectedValue(
      Object.assign(new Error("conflict"), {
        status: 409,
        body: { code: "MONO_HISTORY_FROM_OTHER_CLIENT" },
      }),
    );
    renderSection();

    fireEvent.change(await screen.findByPlaceholderText("Токен Monobank API"), {
      target: { value: "tok-12345678901" },
    });
    fireEvent.click(screen.getByText("Підключити Monobank"));
    await screen.findByText("На акаунті лишилась стара історія Monobank");
    fireEvent.click(screen.getByRole("button", { name: "Скасувати" }));

    expect(
      screen.queryByText("На акаунті лишилась стара історія Monobank"),
    ).toBeNull();
    expect(api.deleteData).not.toHaveBeenCalled();
  });
});
