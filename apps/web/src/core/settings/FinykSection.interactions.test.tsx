/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { finykKeys } from "@shared/lib/api/queryKeys";
import { renderSettingsSection } from "../../test/helpers/collapsibleSection";

// Extends FinykSection.test.tsx with the interaction-heavy branches: custom
// categories, webhook connect error handling, backfill, disconnect confirm,
// cache clear, refresh, and the not-Pro paywall gate.

const apiState = vi.hoisted(() => ({
  isPro: true,
}));

// Controllable backfill progress state — allows individual tests to simulate
// the "running" status without re-hoisting the whole mock.
const backfillState = vi.hoisted(() => ({
  status: null as string | null,
}));

vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return {
    ...actual,
    monoWebhookApi: {
      syncState: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      backfill: vi.fn(),
      accounts: vi.fn(),
      transactions: vi.fn(),
    },
    privatApi: { balanceFinal: vi.fn() },
    // Silpo card renders alongside Monobank in the same "Фінік" group —
    // without this mock `useSilpoSyncState` would hit the real (unmocked)
    // `httpClient` fetch in jsdom.
    silpoApi: {
      syncState: vi.fn().mockResolvedValue({
        status: "disconnected",
        accessTokenExpiresAt: null,
        lastSyncAt: null,
        receiptsCount: 0,
      }),
      sync: vi.fn(),
      disconnect: vi.fn(),
      wipe: vi.fn(),
      receipts: vi.fn(),
      receiptDetail: vi.fn(),
    },
    silpoConnectUrl: () => "https://example.test/api/v1/silpo/connect",
    // Treat any plain object carrying a `kind` discriminator as an ApiError so
    // the error-branch logic (auth / aborted) can be exercised without
    // constructing real ApiError instances.
    isApiError: (e: unknown): boolean =>
      typeof e === "object" && e !== null && "kind" in e,
  };
});

const storageMock = vi.hoisted(() => ({
  customCategories: [] as {
    id: string;
    label: string;
    kind?: "expense" | "income";
  }[],
  budgets: [] as unknown[],
  addCustomCategory: vi.fn(),
  removeCustomCategory: vi.fn(),
  restoreCustomCategory: vi.fn(),
}));
const toastShow = vi.hoisted(() => vi.fn());
vi.mock("@finyk/hooks/useStorage", () => ({
  useStorage: () => storageMock,
}));

// `SilpoIntegrationSection` calls `useToast()` (sync/disconnect/wipe result
// toasts) — this suite has no `<ToastProvider>` in its render tree, so
// stub the hook directly rather than adding an unrelated provider.
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({
    show: toastShow,
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
  }),
}));

vi.mock("../billing/usePlan", () => ({
  usePlan: () => ({
    plan: apiState.isPro ? "pro" : "free",
    isPro: apiState.isPro,
    isLoading: false,
  }),
}));

const removeFinykStorageItem = vi.hoisted(() => vi.fn());
vi.mock("@finyk/lib/finykStorage", () => ({
  removeItem: removeFinykStorageItem,
}));

vi.mock("@finyk/hooks/useMonoBackfillProgress", () => ({
  useMonoBackfillProgress: () => ({
    progress: backfillState.status
      ? {
          status: backfillState.status,
          accountsProcessed: 1,
          accountsTotal: 3,
          transactionsProcessed: 42,
          lastError: null,
        }
      : null,
  }),
}));

import { monoWebhookApi } from "@shared/api";
import { FinykSection } from "./FinykSection";

const mockedSyncState = monoWebhookApi.syncState as unknown as ReturnType<
  typeof vi.fn
>;
const mockedConnect = monoWebhookApi.connect as unknown as ReturnType<
  typeof vi.fn
>;
const mockedDisconnect = monoWebhookApi.disconnect as unknown as ReturnType<
  typeof vi.fn
>;
const mockedBackfill = monoWebhookApi.backfill as unknown as ReturnType<
  typeof vi.fn
>;

const DISCONNECTED = {
  status: "disconnected" as const,
  webhookActive: false,
  lastEventAt: null,
  lastBackfillAt: null,
  accountsCount: 0,
};

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = renderSettingsSection(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FinykSection />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

describe("FinykSection interactions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiState.isPro = true;
    storageMock.customCategories = [];
    storageMock.budgets = [];
    backfillState.status = null;
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("keeps expense and income lists separate and searches category names", () => {
    storageMock.customCategories = [
      { id: "expense-1", label: "Хобі", kind: "expense" },
      { id: "expense-2", label: "Подорожі", kind: "expense" },
      { id: "income-1", label: "Оренда", kind: "income" },
    ];
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    expect(screen.queryByText("Хобі")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Власні категорії/ }));
    expect(screen.getByText("Хобі")).toBeInTheDocument();
    expect(screen.queryByText("Оренда")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "хобі" },
    });
    expect(screen.queryByText("Подорожі")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Надходження" }));
    expect(screen.getByText("Оренда")).toBeInTheDocument();
    expect(screen.queryByText("Хобі")).not.toBeInTheDocument();
  });

  it("shows the existing 80-category limit before adding a category", () => {
    storageMock.customCategories = Array.from({ length: 80 }, (_, i) => ({
      id: `cat-${i}`,
      label: `Категорія ${i}`,
    }));
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: /^Власні категорії/ }));
    expect(screen.getByLabelText("Назва нової категорії")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Додати" })).toBeDisabled();
    expect(storageMock.addCustomCategory).not.toHaveBeenCalled();
  });

  it("renders an empty-state when there are no custom categories", async () => {
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Власні категорії/,
      }),
    );
    expect(
      await screen.findByText("Поки немає власних категорій"),
    ).toBeInTheDocument();
  });

  it("adds a custom category via the Додати button", async () => {
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Власні категорії/,
      }),
    );
    const input = await screen.findByPlaceholderText("Назва категорії");
    fireEvent.change(input, { target: { value: "Хобі" } });
    fireEvent.click(screen.getByText("Додати"));
    expect(storageMock.addCustomCategory).toHaveBeenCalledWith("Хобі");
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("adds a custom category via the Enter key", async () => {
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Власні категорії/,
      }),
    );
    const input = await screen.findByPlaceholderText("Назва категорії");
    fireEvent.change(input, { target: { value: "Подорожі" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(storageMock.addCustomCategory).toHaveBeenCalledWith("Подорожі");
  });

  it("adds an income category to the separate income catalog", async () => {
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Власні категорії/,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Надходження" }));
    const input = screen.getByPlaceholderText("Назва категорії");
    fireEvent.change(input, { target: { value: "Оренда" } });
    fireEvent.click(screen.getByText("Додати"));
    expect(storageMock.addCustomCategory).toHaveBeenCalledWith("Оренда", {
      kind: "income",
    });
  });

  it("lists and removes existing custom categories", async () => {
    storageMock.customCategories = [{ id: "c1", label: "🎨 Хобі" }];
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Власні категорії/,
      }),
    );
    expect(await screen.findByText("🎨 Хобі")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Видалити"));
    // Без підтвердження видалення не відбувається.
    expect(storageMock.removeCustomCategory).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Видалити" }));
    expect(storageMock.removeCustomCategory).toHaveBeenCalledWith("c1");
  });

  it("після видалення категорії показує тост «Скасувати», що відновлює її (data-25)", async () => {
    storageMock.customCategories = [{ id: "c1", label: "Хобі" }];
    const removal = { category: { id: "c1", label: "Хобі" } };
    storageMock.removeCustomCategory.mockReturnValueOnce(removal);
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: /^Власні категорії/ }));
    fireEvent.click(await screen.findByText("Видалити"));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Видалити" }));

    expect(toastShow).toHaveBeenCalledTimes(1);
    const [msg, , , action] = toastShow.mock.calls[0]!;
    expect(String(msg)).toContain("«Хобі»");
    expect(String(msg)).toContain("«Інше»");
    expect(action.label).toBe("Скасувати");
    action.onClick();
    expect(storageMock.restoreCustomCategory).toHaveBeenCalledWith(removal);
  });

  it("counts only single-category limits of the deleted category in the confirmation", async () => {
    storageMock.customCategories = [{ id: "c1", label: "Хобі" }];
    storageMock.budgets = [
      { id: "b1", type: "limit", categoryId: "c1", limit: 500 },
      {
        id: "b2",
        type: "limit",
        categoryId: "c1",
        categoryIds: ["c1"],
        limit: 1,
      },
      {
        id: "b3",
        type: "limit",
        categoryId: "c1",
        categoryIds: ["c1", "food"],
        limit: 1,
      },
      { id: "b4", type: "limit", categoryId: "food", limit: 1 },
    ];
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Власні категорії/,
      }),
    );
    fireEvent.click(await screen.findByText("Видалити"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("зараз їх: 2");
  });

  it("does not remove a custom category when the confirmation is cancelled", async () => {
    storageMock.customCategories = [{ id: "c1", label: "Хобі" }];
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Власні категорії/,
      }),
    );
    fireEvent.click(await screen.findByText("Видалити"));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Скасувати" }));
    expect(storageMock.removeCustomCategory).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("validates an empty token on connect", async () => {
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    const btn = await screen.findByText("Підключити Monobank");
    fireEvent.click(btn);
    expect(await screen.findByText("Введи токен")).toBeInTheDocument();
    expect(mockedConnect).not.toHaveBeenCalled();
  });

  // Регресія навпаки: до 2026-09-02 тут стояв пейволл, і цей тест вимагав
  // його появи. Канон каже протилежне — «банк-sync Free назавжди»
  // (product-overview.md, рядок 7), тож перевіряємо, що Free-юзер
  // підключається без жодної перепони.
  it("connects for a Free user — bank sync is not gated", async () => {
    apiState.isPro = false;
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    const input = await screen.findByPlaceholderText("Токен Monobank API");
    fireEvent.change(input, { target: { value: "tok" } });
    fireEvent.click(screen.getByText("Підключити Monobank"));
    await waitFor(() => expect(mockedConnect).toHaveBeenCalled());
    expect(mockedConnect).toHaveBeenCalledWith("tok", expect.anything());
  });

  it("surfaces a server message when connect throws an auth error", async () => {
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    mockedConnect.mockRejectedValue({
      kind: "http",
      isAuth: true,
      serverMessage: "Токен недійсний",
    });
    renderSection();
    const input = await screen.findByPlaceholderText("Токен Monobank API");
    fireEvent.change(input, { target: { value: "bad-token" } });
    fireEvent.click(screen.getByText("Підключити Monobank"));
    expect(await screen.findByText("Токен недійсний")).toBeInTheDocument();
  });

  it("shows a timeout message when connect aborts", async () => {
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    mockedConnect.mockRejectedValue({ kind: "aborted" });
    renderSection();
    const input = await screen.findByPlaceholderText("Токен Monobank API");
    fireEvent.change(input, { target: { value: "tok" } });
    fireEvent.click(screen.getByText("Підключити Monobank"));
    expect(
      await screen.findByText("Monobank API не відповідає. Спробуй пізніше."),
    ).toBeInTheDocument();
  });

  it("toggles webhook token visibility", async () => {
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    renderSection();
    const input = (await screen.findByPlaceholderText(
      "Токен Monobank API",
    )) as HTMLInputElement;
    expect(input.type).toBe("password");
    fireEvent.click(screen.getByLabelText("Показати токен"));
    expect(input.type).toBe("text");
    fireEvent.click(screen.getByLabelText("Приховати токен"));
    expect(input.type).toBe("password");
  });

  it("triggers a backfill when connected", async () => {
    mockedSyncState.mockResolvedValue({
      status: "active",
      webhookActive: true,
      lastEventAt: null,
      lastBackfillAt: null,
      accountsCount: 2,
    });
    mockedBackfill.mockResolvedValue(undefined);
    renderSection();
    const btn = await screen.findByText("Синхронізувати історію");
    fireEvent.click(btn);
    await waitFor(() => expect(mockedBackfill).toHaveBeenCalledTimes(1));
  });

  it("disconnects through the confirm modal when connected", async () => {
    mockedSyncState.mockResolvedValue({
      status: "active",
      webhookActive: true,
      lastEventAt: null,
      lastBackfillAt: null,
      accountsCount: 1,
    });
    mockedDisconnect.mockResolvedValue(undefined);
    renderSection();
    fireEvent.click(await screen.findByText("Відключити Monobank"));

    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Лишити історію" }),
    );
    await waitFor(() => expect(mockedDisconnect).toHaveBeenCalledTimes(1));
  });

  it("reloads transaction queries through the confirm modal without removing local storage", async () => {
    mockedSyncState.mockResolvedValue({
      ...DISCONNECTED,
      status: "active",
      webhookActive: true,
      accountsCount: 1,
    });
    renderSection();
    fireEvent.click(await screen.findByText("Перезавантажити операції"));

    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByText("Перезавантажити"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(removeFinykStorageItem).not.toHaveBeenCalled();
  });

  it("refreshes all data on demand", async () => {
    mockedSyncState.mockResolvedValue({
      ...DISCONNECTED,
      status: "active",
      webhookActive: true,
      accountsCount: 1,
    });
    renderSection();
    const btn = await screen.findByText("Оновити дані");
    fireEvent.click(btn);
    // Button flips to the busy label while the invalidations resolve.
    await waitFor(() =>
      expect(screen.getByText("Оновити дані")).toBeInTheDocument(),
    );
  });

  // ── Additional branches ────────────────────────────────────────────────────

  it("renders a yellow pending indicator when status=pending", async () => {
    mockedSyncState.mockResolvedValue({
      status: "pending",
      webhookActive: false,
      lastEventAt: null,
      lastBackfillAt: null,
      accountsCount: 1,
    });
    renderSection();
    expect(await screen.findByText("Синхронізація очікує")).toBeInTheDocument();
    const row = screen
      .getByText("Синхронізація очікує")
      .closest("[data-content-row]");
    expect(row?.querySelector(".bg-warning")).toBeInTheDocument();
  });

  it("renders a red error indicator when status is an unknown/error value", async () => {
    mockedSyncState.mockResolvedValue({
      status: "error",
      webhookActive: false,
      lastEventAt: null,
      lastBackfillAt: null,
      accountsCount: 0,
    });
    renderSection();
    expect(
      await screen.findByText("Синхронізація не працює"),
    ).toBeInTheDocument();
    const row = screen
      .getByText("Синхронізація не працює")
      .closest("[data-content-row]");
    expect(row?.querySelector(".bg-danger")).toBeInTheDocument();
  });

  it("shows Re-sync… and disables the button when backfill is running", async () => {
    backfillState.status = "running";
    mockedSyncState.mockResolvedValue({
      status: "active",
      webhookActive: true,
      lastEventAt: null,
      lastBackfillAt: null,
      accountsCount: 2,
    });
    renderSection();
    const btn = await screen.findByText("Повторна синхронізація…");
    expect(btn).toBeTruthy();
    expect((btn.closest("button") as HTMLButtonElement | null)?.disabled).toBe(
      true,
    );
  });

  // Друга половина того самого рішення: backfill — теж частина
  // безкоштовного банк-синку, не окрема Pro-фіча.
  it("runs backfill for a Free user — history sync is not gated", async () => {
    apiState.isPro = false;
    mockedSyncState.mockResolvedValue({
      status: "active",
      webhookActive: true,
      lastEventAt: null,
      lastBackfillAt: null,
      accountsCount: 2,
    });
    renderSection();
    const btn = await screen.findByText("Синхронізувати історію");
    fireEvent.click(btn);
    await waitFor(() => expect(mockedBackfill).toHaveBeenCalled());
  });

  it("shows a backfill API error in the connected state and clears it after retry", async () => {
    mockedSyncState.mockResolvedValue({
      status: "active",
      webhookActive: true,
      lastEventAt: null,
      lastBackfillAt: null,
      accountsCount: 2,
    });
    mockedBackfill
      .mockRejectedValueOnce(new Error("Помилка re-sync"))
      .mockResolvedValueOnce(undefined);
    renderSection();
    const btn = await screen.findByText("Синхронізувати історію");
    fireEvent.click(btn);
    await waitFor(() => expect(mockedBackfill).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не вдалося повторити синхронізацію. Спробуй ще раз.",
    );

    fireEvent.click(screen.getByText("Синхронізувати історію"));
    await waitFor(() => expect(mockedBackfill).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("keeps webhook queries mounted and shows an error when disconnect fails", async () => {
    const activeState = {
      status: "active" as const,
      webhookActive: true,
      lastEventAt: null,
      lastBackfillAt: null,
      accountsCount: 1,
    };
    mockedSyncState.mockResolvedValue(activeState);
    mockedDisconnect.mockRejectedValue(new Error("Не вдалося відʼєднатися"));
    const { client } = renderSection();

    fireEvent.click(await screen.findByText("Відключити Monobank"));
    const removeQueries = vi.spyOn(client, "removeQueries");
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Лишити історію",
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не вдалося відключити Monobank. Спробуй ще раз.",
    );
    expect(removeQueries).not.toHaveBeenCalled();
    expect(client.getQueryData(finykKeys.monoSyncState)).toEqual(activeState);
    expect(screen.getByText("Синхронізація активна")).toBeInTheDocument();
  });

  it("Enter key in the webhook token input submits the form", async () => {
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    mockedConnect.mockResolvedValue({ status: "active", accountsCount: 1 });
    renderSection();
    const input = await screen.findByPlaceholderText("Токен Monobank API");
    fireEvent.change(input, { target: { value: "tok-enter" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(mockedConnect).toHaveBeenCalledWith(
        "tok-enter",
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
  });

  it("shows generic connect error for non-auth, non-aborted failures", async () => {
    mockedSyncState.mockResolvedValue(DISCONNECTED);
    mockedConnect.mockRejectedValue(new Error("Мережева помилка"));
    renderSection();
    const input = await screen.findByPlaceholderText("Токен Monobank API");
    fireEvent.change(input, { target: { value: "tok" } });
    fireEvent.click(screen.getByText("Підключити Monobank"));
    expect(
      await screen.findByText(
        "Не вдалося підключити Monobank. Спробуй ще раз.",
      ),
    ).toBeInTheDocument();
  });

  it("shows lastEventAt timestamp when webhook is connected and event exists", async () => {
    mockedSyncState.mockResolvedValue({
      status: "active",
      webhookActive: true,
      lastEventAt: "2024-03-15T14:30:00Z",
      lastBackfillAt: null,
      accountsCount: 2,
    });
    renderSection();
    await screen.findByText("Синхронізація активна");
    const statusSection = screen.getByText(
      "Синхронізація активна",
    ).parentElement;
    // Іменований формат `formatDateTimeShort` у київській зоні (PR-C3,
    // хвиля 8): 14:30 UTC = 16:30 за Києвом (до переходу на літній час).
    expect(statusSection?.textContent).toContain("· 15 бер., 16:30");
  });
});
