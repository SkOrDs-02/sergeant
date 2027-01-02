// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

// The transaction-details sheet renders a "Чек" section
// (`SilpoReceiptSection`) that reads `useSilpoSyncState` via
// `@tanstack/react-query` — mock the API so this suite (which predates the
// Silpo experiment and has no `QueryClientProvider`-independent stubbing
// story) doesn't hit a real, unmocked `httpClient` fetch. Status stays
// "disconnected", so the section renders nothing and every existing
// assertion here is unaffected.
vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return {
    ...actual,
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
  };
});

const { mockRequestCloudPull, mockMonoRefresh, mockToast } = vi.hoisted(() => ({
  mockRequestCloudPull: vi.fn(() => Promise.resolve()),
  mockMonoRefresh: vi.fn(() => Promise.resolve()),
  mockToast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@shared/components/ui/VirtualList", () => ({
  VirtualList: ({
    items,
    children,
  }: {
    items: unknown[];
    children: (item: unknown, index: number) => React.ReactNode;
  }) => (
    <div data-testid="virtual-list">
      {items.map((item, i) => (
        <div key={i}>{children(item, i)}</div>
      ))}
    </div>
  ),
}));

vi.mock("@shared/lib/modules/cloudPullRequest", () => ({
  requestCloudPull: mockRequestCloudPull,
}));

vi.mock("@shared/hooks/useCloudPullPending", () => ({
  useCloudPullPending: vi.fn(() => false),
}));

vi.mock("@shared/hooks/useToast", () => ({
  useToast: vi.fn(() => mockToast),
}));

vi.mock("@shared/components/ui/PullToRefresh", () => ({
  PullToRefresh: ({
    children,
    onRefresh,
    onError,
  }: {
    children: React.ReactNode;
    onRefresh?: () => Promise<void> | void;
    onError?: (err: unknown) => void;
  }) => (
    <div data-testid="pull-to-refresh">
      <button
        type="button"
        data-testid="trigger-refresh"
        onClick={() => {
          // Як справжній хук жесту: відмова йде в `onError`.
          void Promise.resolve()
            .then(onRefresh)
            .catch((err: unknown) => onError?.(err));
        }}
      >
        Оновити
      </button>
      {children}
    </div>
  ),
}));

import { Transactions } from "./Transactions";
import type {
  TransactionsMonoSlice,
  TransactionsStorageSlice,
} from "./Transactions";
import { requestCloudPull } from "@shared/lib/modules/cloudPullRequest";
import { safeReadLS, safeWriteLS } from "@shared/lib/storage/storage";
import {
  __resetStorageReadyForTests,
  markStorageBooting,
  markStorageReady,
} from "../../../../core/db/storageReady";
import {
  FINYK_TRANSFER_SUGGESTION_REJECTED_KEY,
  FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY,
  FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY,
} from "@sergeant/finyk-domain/storage-keys";

const KYIV = new Date("2026-06-15T09:00:00Z");

function mkJuneTx(
  id: string,
  amount: number,
  opts: { time?: number } = {},
): Transaction {
  const time =
    opts.time ??
    Math.floor(new Date("2026-06-04T12:00:00+03:00").getTime() / 1000);
  return {
    id,
    amount,
    time,
    date: "2026-06-04",
    description: "Сільпо",
    mcc: 0,
    categoryId: "other",
    type: amount > 0 ? "income" : "expense",
    source: "mono",
    accountId: "mono-1",
    manual: false,
    _source: "mono",
    _accountId: "mono-1",
    _manual: false,
  };
}

const SAMPLE_TX = mkJuneTx("tx-1", -250);

function buildMono(
  overrides: Partial<TransactionsMonoSlice> = {},
): TransactionsMonoSlice {
  return {
    realTx: [],
    loadingTx: false,
    lastUpdated: null,
    syncState: { status: "idle" },
    accounts: [],
    fetchMonth: vi.fn(() => Promise.resolve()),
    historyTx: [],
    loadingHistory: false,
    refresh: mockMonoRefresh,
    ...overrides,
  };
}

function buildStorage(
  overrides: Partial<TransactionsStorageSlice> = {},
): TransactionsStorageSlice {
  return {
    hiddenTxIds: [],
    hideTx: vi.fn(),
    excludedTxIds: new Set<string>(),
    excludedStatTxIds: [],
    toggleExcludeFromStats: vi.fn(),
    txCategories: {},
    customCategories: [],
    overrideCategory: vi.fn(),
    txSplits: {},
    setSplitTx: vi.fn(),
    txNotes: {},
    setTxNote: vi.fn(),
    manualExpenses: [],
    addManualExpense: vi.fn(),
    removeManualExpense: vi.fn(),
    manualDebts: [],
    setManualDebts: vi.fn(),
    setLinkedTxRole: vi.fn(),
    ...overrides,
  };
}

/** Рядок пошуку й фільтрів живе за значком лупи. */
function openSearch() {
  const button = screen.queryByRole("button", { name: "Пошук операцій" });
  if (button) fireEvent.click(button);
}

import { FinykActionsProvider } from "../../components/FinykQuickActions";
const onImport = vi.fn();
function renderTransactions(
  overrides: {
    mono?: Partial<TransactionsMonoSlice>;
    storage?: Partial<TransactionsStorageSlice>;
  } & Omit<
    Partial<Parameters<typeof Transactions>[0]>,
    "mono" | "storage"
  > = {},
) {
  const { mono, storage, ...rest } = overrides;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    // Деталі транзакції відкривають `SilpoReceiptSection`, а той ходить у
    // `useNavigate` (CTA «Звʼязати Сільпо») — хук кидає без роутер-контексту.
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <FinykActionsProvider
          value={{ onImport, onRecord: vi.fn(), onReceipt: vi.fn() }}
        >
          <Transactions
            mono={buildMono(mono)}
            storage={buildStorage(storage)}
            {...rest}
          />
        </FinykActionsProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("Transactions page shell", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(KYIV);
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("дає імпортувати документи в порожній місяць", () => {
    renderTransactions({ mono: { realTx: [] } });
    fireEvent.click(screen.getByRole("button", { name: "Імпорт документів" }));
    expect(onImport).toHaveBeenCalledTimes(1);
  });
  it("прибирає дії при вході у вибір ще до першої позначки", () => {
    renderTransactions({ mono: { realTx: [mkJuneTx("a", -300)] } });
    const names = ["Запис", "Чек", "Імпорт документів"];
    for (const name of names)
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Вибрати кілька" }));
    for (const name of names)
      expect(screen.queryByRole("button", { name })).toBeNull();
  });
  // PR-F4 (аудит 2026-09-13, хвиля 6; ревізія 2026-11-17): маркер у рядку
  // пінили чипи й список, але не те, що сторінка будує набір із
  // `storage.excludedStatTxIds`. Без цієї ланки пакетна дія знову міняла б
  // підсумки без сліду в списку.
  it("експорт стоїть за лупою, перевірка показує лише витрати з іншої категорії", () => {
    const unknown = { ...mkJuneTx("unknown", -400), description: "Тест 521" };
    const known = { ...mkJuneTx("known", 500), description: "Дохід 522" };
    renderTransactions({ mono: { realTx: [unknown, known] } });
    expect(
      screen.queryByRole("button", { name: /Експорт операцій/ }),
    ).toBeNull();
    openSearch();
    expect(
      screen.getByRole("button", { name: /Експорт операцій/ }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /Перевірити витрати без категорії/ }),
    );
    expect(screen.getByText("Тест 521")).toBeInTheDocument();
    expect(screen.queryByText("Дохід 522")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Скинути перевірку/ }));
    expect(screen.queryByText("Тест 521")).toBeNull();
  });
  it("marks only the rows the person excluded from stats", () => {
    const kept = { ...mkJuneTx("tx-kept", -300), description: "Аптека" };
    const excluded = { ...mkJuneTx("tx-out", -400), description: "Борг Олі" };
    renderTransactions({
      mono: { realTx: [kept, excluded] },
      // Як у живому `useStorage`: явне «не в статистиці» входить і в
      // загальний набір виключених.
      storage: {
        excludedStatTxIds: ["tx-out"],
        excludedTxIds: new Set(["tx-out"]),
      },
    });
    const day = screen.getByRole("button", { expanded: false, name: /−3\s*₴/ });
    // Сума дня рахує лише рядок, що лишився в статистиці.
    expect(day).toHaveTextContent(/−3\s₴/);
    fireEvent.click(day);
    expect(screen.getByText("Борг Олі")).toBeInTheDocument();
    expect(screen.getAllByText("не в статистиці")).toHaveLength(1);
  });

  it("дрил-даун з Аналітики: категорія за минулий місяць відкриває Операції на тому ж місяці", () => {
    const fetchMonth = vi.fn(() => Promise.resolve());
    const mayTime = Math.floor(
      new Date("2026-05-12T12:00:00+03:00").getTime() / 1000,
    );
    const foodMay = {
      ...mkJuneTx("food-may", -100, { time: mayTime }),
      description: "Травнева їжа",
      date: "2026-05-12",
    };
    const taxiMay = {
      ...mkJuneTx("taxi-may", -200, { time: mayTime }),
      description: "Травневе таксі",
      date: "2026-05-12",
    };
    renderTransactions({
      mono: { fetchMonth, historyTx: [foodMay, taxiMay] },
      storage: {
        txCategories: { "food-may": "food", "taxi-may": "transport" },
      },
      categoryFilter: "food",
      categoryMonth: { year: 2026, month: 5 },
    });
    expect(screen.getByText(/травень 2026/i)).toBeInTheDocument();
    expect(fetchMonth).toHaveBeenCalledWith(2026, 4);
    // Лишився рівно один рядок (категорія «food»), а не всі два за травень.
    openSearch();
    expect(
      screen.getByRole("button", { name: "Експорт операцій у CSV: 1" }),
    ).toBeInTheDocument();
  });

  describe("CSV-експорт: коли казати «Вивантажено»", () => {
    // Справжній ланцюжок `exportTransactionsCsv` → `saveStringAsFile`;
    // підмінена лише межа браузера: blob-URL, клік по `<a download>`,
    // `navigator.share` і ознаки iOS standalone-PWA. Деталі віддачі файла
    // пінує `shared/lib/ui/export.test.ts`.
    const NAV_PROPS = ["share", "canShare", "standalone"] as const;
    let createObjectURL: ReturnType<typeof vi.fn>;
    let downloadName: string | null;

    beforeEach(() => {
      createObjectURL = vi.fn(() => "blob:mock-url");
      Object.defineProperty(URL, "createObjectURL", {
        value: createObjectURL,
        configurable: true,
      });
      Object.defineProperty(URL, "revokeObjectURL", {
        value: vi.fn(),
        configurable: true,
      });
      downloadName = null;
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        function (this: HTMLAnchorElement) {
          downloadName = this.download;
        },
      );
    });

    afterEach(() => {
      vi.restoreAllMocks();
      for (const key of NAV_PROPS) {
        Reflect.deleteProperty(navigator, key);
      }
    });

    /** iOS standalone-PWA з `navigator.share`, що відповідає `share`. */
    function asIosPwa(share: () => Promise<void>) {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
      );
      const shareFn = vi.fn(share);
      Object.defineProperty(navigator, "standalone", {
        value: true,
        configurable: true,
      });
      Object.defineProperty(navigator, "canShare", {
        value: () => true,
        configurable: true,
      });
      Object.defineProperty(navigator, "share", {
        value: shareFn,
        configurable: true,
      });
      return shareFn;
    }

    const clickExport = async () => {
      renderTransactions({ mono: { realTx: [SAMPLE_TX] } });
      openSearch();
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: /Експорт операцій у CSV/ }),
        );
      });
    };

    it("звичайне завантаження → тост із кількістю рядків і файл видимого місяця", async () => {
      await clickExport();
      expect(downloadName).toBe("finyk-2026-06.csv");
      expect(mockToast.success).toHaveBeenCalledWith("Вивантажено операцій: 1");
      expect(mockToast.error).not.toHaveBeenCalled();
    });

    it("iOS PWA: файл іде в «Поділитись», тост після шерингу", async () => {
      const share = asIosPwa(() => Promise.resolve());
      await clickExport();
      expect(share).toHaveBeenCalledTimes(1);
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(mockToast.success).toHaveBeenCalledWith("Вивантажено операцій: 1");
    });

    it("скасування аркуша «Поділитись» — без тосту: вивантаження не було", async () => {
      asIosPwa(() =>
        Promise.reject(
          Object.assign(new Error("closed"), { name: "AbortError" }),
        ),
      );
      await clickExport();
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(mockToast.success).not.toHaveBeenCalled();
      expect(mockToast.error).not.toHaveBeenCalled();
    });

    it("збій віддачі — тост «Не вдалося вивантажити операції» з «Повторити»", async () => {
      createObjectURL.mockImplementationOnce(() => {
        throw new Error("boom");
      });
      await clickExport();
      expect(mockToast.success).not.toHaveBeenCalled();
      expect(mockToast.error).toHaveBeenCalledTimes(1);
      expect(String(mockToast.error.mock.calls[0]![0])).toMatch(
        /вивантажити операції/,
      );

      // «Повторити» збирає файл заново і, коли віддача вдалась, каже
      // «Вивантажено…».
      const action = mockToast.error.mock.calls[0]![2] as {
        label: string;
        onClick: () => void;
      };
      expect(action.label).toBe("Повторити");
      await act(async () => {
        action.onClick();
      });
      expect(createObjectURL).toHaveBeenCalledTimes(2);
      expect(mockToast.success).toHaveBeenCalledWith("Вивантажено операцій: 1");
    });
  });

  it("renders the header month label for the current Kyiv month", () => {
    renderTransactions();
    expect(screen.getByText(/червень 2026/i)).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Керування операціями" }),
    ).toBeInTheDocument();
  });

  it("renders the sync pill when sync is not ok", () => {
    renderTransactions({
      mono: buildMono({
        syncState: {
          status: "error",
          source: "network",
          accountsOk: 1,
          accountsTotal: 2,
        },
      }),
    });
    expect(screen.getByText("не синхронізовано")).toBeInTheDocument();
  });

  it("renders the transaction filter toolbar", () => {
    renderTransactions();
    expect(
      screen.getByRole("toolbar", { name: "Фільтр операцій" }),
    ).toBeInTheDocument();
  });

  it("shows and clears the URL-driven today filter", () => {
    const onClearDayFilter = vi.fn();
    renderTransactions({ dayFilter: "today", onClearDayFilter });
    expect(screen.getByText("Лише сьогодні")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Показати всі дні" }));
    expect(onClearDayFilter).toHaveBeenCalledTimes(1);
  });

  it("confirms an unambiguous transfer pair on both transactions", () => {
    const overrideCategory = vi.fn();
    const outgoing = {
      ...SAMPLE_TX,
      id: "transfer-out",
      amount: -50_000,
      description: "Переказ між картками",
      accountId: "black",
      _accountId: "black",
    };
    const incoming = {
      ...SAMPLE_TX,
      id: "transfer-in",
      amount: 50_000,
      description: "З картки на картку",
      accountId: "white",
      _accountId: "white",
      type: "income" as const,
    };
    renderTransactions({
      mono: {
        realTx: [outgoing, incoming],
        accounts: [
          { id: "black", type: "black", maskedPan: ["****1111"] },
          { id: "white", type: "white", maskedPan: ["****2222"] },
        ],
      },
      storage: { overrideCategory },
    });

    expect(screen.getByText("Схоже на внутрішній переказ")).toBeInTheDocument();
    expect(screen.getByText(/^Звідки/).parentElement).toHaveTextContent(
      "Чорна",
    );
    expect(screen.getByText(/^Куди/).parentElement).toHaveTextContent("Біла");
    fireEvent.click(screen.getByRole("button", { name: "Це переказ" }));
    expect(overrideCategory).toHaveBeenNthCalledWith(
      1,
      "transfer-out",
      "internal_transfer",
    );
    expect(overrideCategory).toHaveBeenNthCalledWith(
      2,
      "transfer-in",
      "internal_transfer",
    );
  });

  describe("card ↔ jar transfers", () => {
    // Реальні описи виписки Monobank (звіт власника): жоден не містить
    // слова «переказ», а в `accounts` банок немає — вони лише в `jars`.
    const jarLeg = {
      ...SAMPLE_TX,
      id: "jar-leg",
      amount: -40_000,
      description: "На білу картку",
      accountId: "jar-1",
      _accountId: "jar-1",
    };
    const cardLeg = {
      ...SAMPLE_TX,
      id: "card-leg",
      amount: 40_000,
      description: "Часткове зняття банки «просто»",
      accountId: "white",
      _accountId: "white",
      type: "income" as const,
    };
    const accounts = [{ id: "white", type: "white", maskedPan: ["****2222"] }];

    it("suggests the pair from the real Monobank phrasing alone", () => {
      renderTransactions({ mono: { realTx: [jarLeg, cardLeg], accounts } });
      expect(
        screen.getByText("Схоже на внутрішній переказ"),
      ).toBeInTheDocument();
    });

    it("a leg on a known jar is a marker even when no description is", () => {
      const neutral = [
        { ...jarLeg, description: "Витрата" },
        { ...cardLeg, description: "Надходження" },
      ];
      const { unmount } = renderTransactions({
        mono: { realTx: neutral, accounts },
      });
      expect(
        screen.queryByText("Схоже на внутрішній переказ"),
      ).not.toBeInTheDocument();
      unmount();

      renderTransactions({
        mono: { realTx: neutral, accounts, jars: [{ monoJarId: "jar-1" }] },
      });
      expect(
        screen.getByText("Схоже на внутрішній переказ"),
      ).toBeInTheDocument();
    });
  });

  function buildTransferPair() {
    return [
      {
        ...SAMPLE_TX,
        id: "transfer-out",
        amount: -10_000,
        description: "Переказ",
        accountId: "black",
        _accountId: "black",
      },
      {
        ...SAMPLE_TX,
        id: "transfer-in",
        amount: 10_000,
        description: "Переказ",
        accountId: "white",
        _accountId: "white",
        type: "income" as const,
      },
    ];
  }

  it.each(["transfer-in", "transfer-out"])(
    "не пропонує переказ зі скасованою операцією %s за межами повної пари",
    (id) => {
      renderTransactions({
        mono: { realTx: buildTransferPair() },
        storage: { cancelledTxIds: new Set([id]) },
      });
      expect(
        screen.queryByText("Схоже на внутрішній переказ"),
      ).not.toBeInTheDocument();
    },
  );

  it("holds transfer suggestions until the SQLite storage cache is warm", () => {
    renderTransactions({
      mono: { realTx: buildTransferPair() },
      storage: { storageReady: false },
    });
    expect(
      screen.queryByText("Схоже на внутрішній переказ"),
    ).not.toBeInTheDocument();
  });

  it("snoozes a transfer suggestion via 'Не зараз', persisted for the current Kyiv day", () => {
    const pair = buildTransferPair();
    const { unmount } = renderTransactions({ mono: { realTx: pair } });
    fireEvent.click(screen.getByRole("button", { name: "Не зараз" }));
    expect(
      screen.queryByText("Схоже на внутрішній переказ"),
    ).not.toBeInTheDocument();
    expect(
      safeReadLS<Record<string, string>>(
        FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY,
        {},
      ),
    ).toEqual({ "transfer-out:transfer-in": "2026-06-15" });

    // Remount on the same Kyiv day (e.g. a reload) — stays snoozed.
    unmount();
    renderTransactions({ mono: { realTx: pair } });
    expect(
      screen.queryByText("Схоже на внутрішній переказ"),
    ).not.toBeInTheDocument();
  });

  it("re-shows a snoozed transfer suggestion once the Kyiv day advances", () => {
    const pair = buildTransferPair();
    const { unmount } = renderTransactions({ mono: { realTx: pair } });
    fireEvent.click(screen.getByRole("button", { name: "Не зараз" }));
    unmount();

    vi.setSystemTime(new Date("2026-06-16T09:00:00Z"));
    renderTransactions({ mono: { realTx: pair } });
    expect(screen.getByText("Схоже на внутрішній переказ")).toBeInTheDocument();
  });

  it("re-shows the snoozed transfer on a new Kyiv day without remounting", () => {
    renderTransactions({ mono: { realTx: buildTransferPair() } });
    fireEvent.click(screen.getByRole("button", { name: "Не зараз" }));
    expect(
      screen.queryByText("Схоже на внутрішній переказ"),
    ).not.toBeInTheDocument();
    act(() => {
      vi.setSystemTime(new Date("2026-06-16T09:00:00Z"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByText("Схоже на внутрішній переказ")).toBeInTheDocument();
  });

  it("permanently rejects a transfer suggestion via 'Не переказ', surviving reload and day changes", () => {
    const pair = buildTransferPair();
    const { unmount } = renderTransactions({ mono: { realTx: pair } });
    fireEvent.click(screen.getByRole("button", { name: "Не переказ" }));
    expect(
      screen.queryByText("Схоже на внутрішній переказ"),
    ).not.toBeInTheDocument();
    expect(
      safeReadLS<string[]>(FINYK_TRANSFER_SUGGESTION_REJECTED_KEY, []),
    ).toEqual(["transfer-out:transfer-in"]);

    unmount();
    vi.setSystemTime(new Date("2026-06-16T09:00:00Z"));
    renderTransactions({ mono: { realTx: pair } });
    expect(
      screen.queryByText("Схоже на внутрішній переказ"),
    ).not.toBeInTheDocument();
  });

  it("labels the suggestion as a credit-card repayment when the incoming account has a credit limit", () => {
    const pair = buildTransferPair();
    renderTransactions({
      mono: {
        realTx: pair,
        accounts: [
          { id: "black", type: "black" },
          { id: "white", type: "black", creditLimit: 50_000 },
        ],
      },
    });
    expect(screen.getByText("Схоже на погашення кредитки")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Погашення не витрата: витратами вже були покупки кредиткою.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Схоже на внутрішній переказ"),
    ).not.toBeInTheDocument();
    // Заголовок питає про погашення — кнопки мають відповідати про нього ж,
    // а не про «переказ» (звіт власника 2026-09-14).
    expect(
      screen.getByRole("button", { name: "Так, це погашення" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ні, різні операції" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Пізніше" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Це переказ" }),
    ).not.toBeInTheDocument();
    // Кредитний рахунок названо в рядку напрямку: без цього з двох карток
    // не видно, яка з них кредитка, на якій і тримається вся підказка.
    expect(screen.getByText(/Чорна.*·\sкредитна/)).toBeInTheDocument();
  });

  it("confirms a credit-card repayment via the repayment-worded button", () => {
    const overrideCategory = vi.fn();
    const pair = buildTransferPair();
    renderTransactions({
      mono: {
        realTx: pair,
        accounts: [
          { id: "black", type: "black" },
          { id: "white", type: "black", creditLimit: 50_000 },
        ],
      },
      storage: { overrideCategory },
    });
    fireEvent.click(screen.getByRole("button", { name: "Так, це погашення" }));
    expect(overrideCategory).toHaveBeenNthCalledWith(
      1,
      "transfer-out",
      "internal_transfer",
    );
    expect(overrideCategory).toHaveBeenNthCalledWith(
      2,
      "transfer-in",
      "internal_transfer",
    );
  });

  it("puts the sign on each leg's amount, not on its date", () => {
    const pair = buildTransferPair();
    renderTransactions({ mono: { realTx: pair } });
    // Регресія, заради якої розкладку й переробляли: знак стояв перед датою
    // («−11 вер.») і читався як «мінус одинадцяте», а сума в кутку не
    // належала жодній із двох ніг.
    const card = screen
      .getByText("Схоже на внутрішній переказ")
      .closest("div")?.parentElement;
    expect(card).toBeTruthy();
    expect(card?.textContent).toContain("−100");
    expect(card?.textContent).toContain("+100");
    expect(card?.textContent).not.toMatch(/[−+]\d+\s*(вер|чер)/);
  });

  describe("кілька пропозицій: усі разом і без повторів (фідбек 2026-11-19)", () => {
    const DAY = 24 * 60 * 60;
    function buildSecondPair() {
      const [out, inc] = buildTransferPair();
      return [
        {
          ...out!,
          id: "second-out",
          amount: -30_000,
          time: out!.time + DAY,
          accountId: "white",
          _accountId: "white",
        },
        {
          ...inc!,
          id: "second-in",
          amount: 30_000,
          time: inc!.time + DAY,
          accountId: "fop",
          _accountId: "fop",
        },
      ];
    }

    it("показує обидві пари одним списком, а не по черзі", () => {
      renderTransactions({
        mono: { realTx: [...buildTransferPair(), ...buildSecondPair()] },
      });
      const list = screen.getByRole("region", {
        name: "Схожі на внутрішні перекази",
      });
      expect(within(list).getByText("Пар операцій: 2")).toBeInTheDocument();
      expect(
        within(list).getAllByRole("button", { name: /^Переказ:/ }),
      ).toHaveLength(2);
      expect(
        screen.queryByText("Схоже на внутрішній переказ"),
      ).not.toBeInTheDocument();
    });

    it("«Усе це перекази» позначає обидві ноги кожної пари одним тапом", () => {
      const overrideCategory = vi.fn();
      renderTransactions({
        mono: { realTx: [...buildTransferPair(), ...buildSecondPair()] },
        storage: { overrideCategory },
      });
      fireEvent.click(screen.getByRole("button", { name: "Усе це перекази" }));
      expect(
        overrideCategory.mock.calls.map(([id]) => id as string).sort(),
      ).toEqual(["second-in", "second-out", "transfer-in", "transfer-out"]);
      for (const [, category] of overrideCategory.mock.calls) {
        expect(category).toBe("internal_transfer");
      }
    });

    it("«Не зараз» відкладає до завтра всі пари разом", () => {
      renderTransactions({
        mono: { realTx: [...buildTransferPair(), ...buildSecondPair()] },
      });
      fireEvent.click(screen.getByRole("button", { name: "Не зараз" }));
      expect(
        screen.queryByRole("region", { name: "Схожі на внутрішні перекази" }),
      ).not.toBeInTheDocument();
      expect(
        safeReadLS<Record<string, string>>(
          FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY,
          {},
        ),
      ).toEqual({
        "transfer-out:transfer-in": "2026-06-15",
        "second-out:second-in": "2026-06-15",
      });
    });

    // «Після оновлень наново перепитує»: на жорсткому перезавантаженні
    // екран монтувався раніше за bootstrap `kv_store` і читав порожні
    // відмови з сирого `localStorage`.
    it("не питає до прогріву сховища і перечитує відповіді після нього", () => {
      markStorageBooting();
      try {
        renderTransactions({ mono: { realTx: buildTransferPair() } });
        expect(
          screen.queryByText("Схоже на внутрішній переказ"),
        ).not.toBeInTheDocument();
        // Справжні відповіді стають видимими лише з bootstrap-ом сховища.
        safeWriteLS(FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY, [
          "transfer-out",
          "transfer-in",
        ]);
        act(() => markStorageReady());
        expect(
          screen.queryByText("Схоже на внутрішній переказ"),
        ).not.toBeInTheDocument();
      } finally {
        __resetStorageReadyForTests();
      }
    });

    it("після прогріву без збережених відповідей пропозиція зʼявляється", () => {
      markStorageBooting();
      try {
        renderTransactions({ mono: { realTx: buildTransferPair() } });
        act(() => markStorageReady());
        expect(
          screen.getByText("Схоже на внутрішній переказ"),
        ).toBeInTheDocument();
      } finally {
        __resetStorageReadyForTests();
      }
    });

    it("відхилена операція не повертається в пару з новою операцією", () => {
      const [first, second] = buildTransferPair();
      // Вхідна нога за 2 хв від вихідної, щоб новачок нижче (за 1 хв) став
      // для відхиленої вихідної ноги кращим збігом, ніж її стара пара.
      const pair = [first!, { ...second!, time: second!.time + 120 }];
      const { unmount } = renderTransactions({
        mono: { realTx: [...pair, ...buildSecondPair()] },
      });
      fireEvent.click(
        screen.getAllByRole("button", { name: /^Ні, не переказ:/ })[0]!,
      );
      expect(
        safeReadLS<string[]>(FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY, []),
      ).toHaveLength(2);
      // Одна пара лишилась — звичайна картка, не список з одного рядка.
      expect(
        screen.getByText("Схоже на внутрішній переказ"),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Не переказ" }));
      expect(
        safeReadLS<string[]>(FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY, []),
      ).toHaveLength(4);

      // Пізніше приходить нова операція на ту саму суму поруч у часі з уже
      // відхиленою: раніше відхилена нога ставала її парою, і питання
      // поверталось.
      unmount();
      const newcomer = {
        ...first!,
        id: "newcomer-in",
        amount: 10_000,
        time: first!.time + 60,
        accountId: "jar",
        _accountId: "jar",
        type: "income" as const,
      };
      renderTransactions({
        mono: { realTx: [...pair, ...buildSecondPair(), newcomer] },
      });
      expect(
        screen.queryByText("Схоже на внутрішній переказ"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: "Схожі на внутрішні перекази" }),
      ).not.toBeInTheDocument();
    });
  });

  it("routes the list to the skeleton slot on first-paint loading", () => {
    renderTransactions({
      mono: buildMono({ loadingTx: true, realTx: [] }),
    });
    expect(
      document.querySelectorAll('[aria-busy="true"]').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByTestId("virtual-list")).not.toBeInTheDocument();
  });

  it("routes the list to the filter-empty slot when filters hide every row", () => {
    renderTransactions({
      mono: buildMono({ realTx: [SAMPLE_TX] }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Надходження" }));
    expect(screen.getByText("Немає операцій")).toBeInTheDocument();
    expect(screen.queryByTestId("virtual-list")).not.toBeInTheDocument();
  });

  it("routes the list to the list-scoped no-data state when activeTx is empty and not loading", () => {
    renderTransactions({
      mono: buildMono({ loadingTx: false, realTx: [] }),
    });
    // F1: Транзакції більше НЕ повторюють герой Огляду. Порожній перший
    // вхід віддає власну list-scoped заглушку — див. `TransactionList.tsx`.
    expect(screen.getByText("Операцій ще немає")).toBeInTheDocument();
    expect(screen.queryByTestId("virtual-list")).not.toBeInTheDocument();
  });

  it("renders the virtualized list when filtered rows exist", () => {
    renderTransactions({
      mono: buildMono({ realTx: [SAMPLE_TX] }),
    });
    expect(screen.getByTestId("virtual-list")).toBeInTheDocument();
  });

  it("opens the canonical bank details sheet from a transaction row", () => {
    const overrideCategory = vi.fn();
    renderTransactions({
      mono: { realTx: [SAMPLE_TX] },
      storage: { overrideCategory },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: /четвер, 4 червня/i,
        expanded: false,
      }),
    );
    fireEvent.click(screen.getByText("Сільпо"));

    expect(
      screen.getByRole("dialog", { name: "Деталі операції" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Змінити категорію" }),
    ).not.toBeInTheDocument();
    // Категорії живуть у згорнутому `CategoryPickerField`, а не пласким
    // списком кнопок: спершу тап по тригеру, і лише потім по опції. Тригер
    // шукаємо за `aria-expanded` всередині секції «Категорія та нотатка», а
    // не за назвою авто-категорії — інакше тест ламатиметься щоразу, коли
    // зміниться правило авто-категоризації «Сільпо».
    const categorySection = screen.getByRole("region", {
      name: "Категорія та нотатка",
    });
    expect(screen.queryByRole("button", { name: "Транспорт" })).toBeNull();
    fireEvent.click(
      within(categorySection).getByRole("button", { expanded: false }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Транспорт" }));
    expect(overrideCategory).toHaveBeenCalledWith("tx-1", "transport");
  });

  it("keeps manual rows on the existing full manual-expense editor", () => {
    const onEditManualExpense = vi.fn();
    const manualTransaction = {
      ...SAMPLE_TX,
      id: "manual-row-1",
      manual: true,
      manualId: "manual-1",
      _manual: true,
      _manualId: "manual-1",
      source: "manual",
      _source: "manual",
    } as Transaction;
    renderTransactions({
      mono: { realTx: [manualTransaction] },
      onEditManualExpense,
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: /четвер, 4 червня/i,
        expanded: false,
      }),
    );
    fireEvent.click(screen.getByText("Сільпо"));

    expect(onEditManualExpense).toHaveBeenCalledWith("manual-1");
    expect(
      screen.queryByRole("dialog", { name: "Деталі операції" }),
    ).not.toBeInTheDocument();
  });

  it("handlePullRefresh calls monoRefresh and requestCloudPull(2500)", async () => {
    renderTransactions();
    fireEvent.click(screen.getByTestId("trigger-refresh"));
    await vi.waitFor(() => {
      expect(mockMonoRefresh).toHaveBeenCalledTimes(1);
      expect(requestCloudPull).toHaveBeenCalledWith(2500);
    });
  });

  // PR-X3 (хвиля 8): провал хмарного пулу більше не тоне в
  // `Promise.allSettled` — жест показує тост із «Повторити».
  it("a rejected cloud pull shows the retry toast; retry pulls again", async () => {
    mockRequestCloudPull.mockRejectedValueOnce(new Error("offline"));
    renderTransactions();
    fireEvent.click(screen.getByTestId("trigger-refresh"));
    await vi.waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        "Не вдалося оновити дані. Перевір зʼєднання.",
        undefined,
        expect.objectContaining({ label: "Повторити" }),
      );
    });
    const action = mockToast.error.mock.calls[0]?.[2] as {
      onClick: () => void;
    };
    action.onClick();
    await vi.waitFor(() => {
      expect(mockRequestCloudPull).toHaveBeenCalledTimes(2);
      expect(mockMonoRefresh).toHaveBeenCalledTimes(2);
    });
  });

  // Провал банку свій тост не дає: його стан уже показують шапка й рядок
  // синку, і подвійний сигнал був би шумом.
  it("a rejected bank refresh with a healthy cloud pull shows no toast", async () => {
    mockMonoRefresh.mockRejectedValueOnce(new Error("mono 429"));
    renderTransactions();
    fireEvent.click(screen.getByTestId("trigger-refresh"));
    await vi.waitFor(() => {
      expect(mockRequestCloudPull).toHaveBeenCalledWith(2500);
    });
    await Promise.resolve();
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("coerces an unknown sync status to idle for the sync pill", () => {
    const { rerender } = render(
      <Transactions
        mono={buildMono({
          syncState: { status: "weird-provider-state" },
          lastUpdated: null,
        })}
        storage={buildStorage()}
      />,
    );
    expect(screen.queryByText("синхронізовано")).not.toBeInTheDocument();
    expect(screen.queryByText("не синхронізовано")).not.toBeInTheDocument();
    expect(screen.queryByText(/оновлено ·/)).not.toBeInTheDocument();

    rerender(
      <Transactions
        mono={buildMono({
          syncState: { status: "weird-provider-state" },
          lastUpdated: new Date("2026-06-03T10:55:00+03:00"),
        })}
        storage={buildStorage()}
      />,
    );
    expect(screen.queryByText(/оновлено ·/)).not.toBeInTheDocument();
    expect(screen.queryByText("синхронізовано")).not.toBeInTheDocument();
  });
});
