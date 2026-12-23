// @vitest-environment jsdom
/**
 * IW1: пошук по всіх місяцях (`scope=all`), масове видалення ручних записів,
 * «Повернути у статистику», «Дублювати», діапазон дат і збережені фільтри,
 * пропозиції повернень у «Операціях».
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

const { mockRequestCloudPull, mockMonoRefresh, mockToast } = vi.hoisted(() => ({
  mockRequestCloudPull: vi.fn(() => Promise.resolve()),
  mockMonoRefresh: vi.fn(() => Promise.resolve()),
  mockToast: {
    show: vi.fn().mockReturnValue(1),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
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
  }: {
    children: React.ReactNode;
    onRefresh?: () => Promise<void> | void;
  }) => (
    <div data-testid="pull-to-refresh">
      <button
        type="button"
        data-testid="trigger-refresh"
        onClick={() => void onRefresh?.()}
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

const KYIV = new Date("2026-06-15T09:00:00Z");

function mkJuneTx(id: string, amount: number): Transaction {
  return {
    id,
    amount,
    time: Math.floor(new Date("2026-06-04T12:00:00+03:00").getTime() / 1000),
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

function mkTx(
  id: string,
  amount: number,
  day: string,
  description: string,
): Transaction {
  return {
    ...mkJuneTx(id, amount),
    time: Math.floor(new Date(`${day}T12:00:00+03:00`).getTime() / 1000),
    date: day,
    description,
  };
}

const SILPO_1 = mkTx("tx-1", -84550, "2026-06-04", "Сільпо");
const SILPO_2 = mkTx("tx-2", -76400, "2026-06-01", "СІЛЬПО Київ");
const KAVA = mkTx("tx-3", -14500, "2026-06-03", "Aroma Kava");
const SALARY = mkTx("tx-4", 4500000, "2026-06-02", "Зарплата");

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
  return render(
    <MemoryRouter>
      <Transactions
        mono={buildMono(mono)}
        storage={buildStorage(storage)}
        {...rest}
      />
    </MemoryRouter>,
  );
}

const OLD = mkTx("tx-old", -30000, "2026-03-10", "Сільпо торік");
const OLDER = mkTx("tx-older", -11000, "2026-02-05", "Сільпо лютий");

function renderAt(
  url: string,
  overrides: Parameters<typeof renderTransactions>[0] = {},
) {
  const { mono, storage, ...rest } = overrides;
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Transactions
        mono={buildMono(mono)}
        storage={buildStorage(storage)}
        {...rest}
      />
    </MemoryRouter>,
  );
}

// Сьогодні (15 червня за Києвом) день розгорнутий і без пошуку.
const TODAY_SILPO = mkTx("tx-today", -84550, "2026-06-15", "Сільпо");
const MANUAL_A = {
  id: "ma",
  description: "Ринок А",
  amount: 150,
  category: "food",
  date: "2026-06-15T08:00:00.000Z",
};
const MANUAL_B = {
  id: "mb",
  description: "Ринок Б",
  amount: 70,
  category: "food",
  date: "2026-06-15T08:30:00.000Z",
};

describe("Transactions: IW1", () => {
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

  const search = () => {
    openSearch();
    return screen.getByRole("searchbox", { name: "Пошук операцій" });
  };

  it("«Шукати в усіх місяцях» знаходить старі операції й групує за місяцями", () => {
    renderTransactions({
      mono: { realTx: [SILPO_1], historyTx: [OLD, OLDER] },
    });
    fireEvent.change(search(), { target: { value: "сільпо" } });
    expect(screen.queryByText("Сільпо торік")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: /Шукати в усіх місяцях/ }),
    );

    expect(screen.getByText("Сільпо торік")).toBeInTheDocument();
    expect(screen.getByText("Сільпо лютий")).toBeInTheDocument();
    const headings = screen.getAllByRole("heading", { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual([
      expect.stringMatching(/червень 2026.*· 1/i),
      expect.stringMatching(/березень 2026.*· 1/i),
      expect.stringMatching(/лютий 2026.*· 1/i),
    ]);
    // Підсумок місяця: −845,50 ₴ у червні.
    expect(headings[0]).toHaveTextContent(/845,50/);
    expect(screen.getByRole("status")).toHaveTextContent("Знайдено 3 операції");
    expect(screen.getByRole("status")).not.toHaveTextContent("за червень");
  });

  it("читає scope=all з адреси й повертається до місяця при очищенні запиту", () => {
    renderAt("/finyk/transactions?q=сільпо&scope=all", {
      mono: { realTx: [SILPO_1], historyTx: [OLD] },
    });
    expect(screen.getByText("Сільпо торік")).toBeInTheDocument();
    fireEvent.change(search(), { target: { value: "" } });
    expect(screen.queryByText("Сільпо торік")).toBeNull();
  });

  it("порожній пошук у місяці пропонує пошук в усіх місяцях", () => {
    renderTransactions({ mono: { realTx: [SILPO_1], historyTx: [OLD] } });
    fireEvent.change(search(), { target: { value: "торік" } });
    expect(screen.getByText("Нічого не знайдено")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /Шукати в усіх місяцях/ }),
    );
    expect(screen.getByText("Сільпо торік")).toBeInTheDocument();
  });

  it("масове видалення: кнопка каже скільки ручних, підтвердження, «Скасувати» повертає", () => {
    const removeManualExpense = vi.fn(() => []);
    const addManualExpense = vi.fn();
    renderTransactions({
      mono: { realTx: [TODAY_SILPO] },
      storage: {
        manualExpenses: [MANUAL_A, MANUAL_B],
        removeManualExpense,
        addManualExpense,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Вибрати/ }));
    fireEvent.click(screen.getByText("Ринок А"));
    fireEvent.click(screen.getByText("Ринок Б"));

    fireEvent.click(screen.getByRole("button", { name: "Ще" }));
    fireEvent.click(screen.getByRole("button", { name: "Видалити 2 ручні" }));
    expect(removeManualExpense).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Видалити" }));

    expect(removeManualExpense).toHaveBeenCalledTimes(2);
    const toastCall = mockToast.show.mock.calls[0];
    expect(toastCall?.[0]).toBe("Видалено 2 ручні записи");
    (toastCall?.[3] as { onClick: () => void }).onClick();
    expect(addManualExpense).toHaveBeenCalledTimes(2);
  });

  it("змішаний вибір: видаляються лише ручні, кнопка рахує тільки їх", () => {
    const removeManualExpense = vi.fn(() => []);
    renderTransactions({
      mono: { realTx: [TODAY_SILPO] },
      storage: { manualExpenses: [MANUAL_A], removeManualExpense },
    });
    fireEvent.click(screen.getByRole("button", { name: /Вибрати/ }));
    fireEvent.click(screen.getByText("Сільпо"));
    fireEvent.click(screen.getByText("Ринок А"));
    fireEvent.click(screen.getByRole("button", { name: "Ще" }));
    fireEvent.click(screen.getByRole("button", { name: "Видалити 1 ручний" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Видалити",
      }),
    );
    expect(removeManualExpense).toHaveBeenCalledTimes(1);
    expect(removeManualExpense).toHaveBeenCalledWith("ma");
  });

  it("«Повернути у статистику» замість «Не враховувати», коли все вибране виключене", () => {
    const toggle = vi.fn();
    renderTransactions({
      mono: { realTx: [TODAY_SILPO] },
      storage: {
        excludedStatTxIds: ["tx-today"],
        toggleExcludeFromStats: toggle,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Вибрати/ }));
    fireEvent.click(screen.getByText("Сільпо"));
    fireEvent.click(screen.getByRole("button", { name: "Ще" }));
    expect(
      screen.queryByRole("button", { name: "Не враховувати у статистиці" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Повернути у статистику" }),
    );
    expect(toggle).toHaveBeenCalledWith("tx-today");
  });

  it("повтор витрати з рядка відкриває заповнену форму без запису, в режимі вибору дія зникає", () => {
    const onDuplicate = vi.fn();
    const addManualExpense = vi.fn();
    renderTransactions({
      mono: { realTx: [TODAY_SILPO] },
      storage: {
        manualExpenses: [MANUAL_A, { ...MANUAL_B, kind: "income" }],
        txTags: { manual_ma: ["Ринок"] },
        addManualExpense,
      },
      onDuplicateManualExpense: onDuplicate,
    });
    expect(
      screen.getAllByRole("button", { name: /Повторити витрату/ }),
    ).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: /Повторити витрату.*Ринок А/ }),
    );
    expect(onDuplicate).toHaveBeenCalledWith(MANUAL_A, ["Ринок"]);
    expect(addManualExpense).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Вибрати/ }));
    expect(
      screen.queryByRole("button", { name: /Повторити витрату/ }),
    ).toBeNull();
  });

  it("«Дублювати» зʼявляється лише для одного ручного запису й за наявного колбека", () => {
    const onDuplicate = vi.fn();
    renderTransactions({
      mono: { realTx: [TODAY_SILPO] },
      storage: {
        manualExpenses: [MANUAL_A],
        txTags: { manual_ma: ["Ринок"] },
      },
      onDuplicateManualExpense: onDuplicate,
    });
    fireEvent.click(screen.getByRole("button", { name: /Вибрати/ }));
    fireEvent.click(screen.getByText("Сільпо"));
    expect(screen.queryByRole("button", { name: "Дублювати" })).toBeNull();
    fireEvent.click(screen.getByText("Сільпо"));
    fireEvent.click(screen.getByText("Ринок А"));
    fireEvent.click(screen.getByRole("button", { name: "Ще" }));
    fireEvent.click(screen.getByRole("button", { name: "Дублювати" }));
    expect(onDuplicate).toHaveBeenCalledWith(MANUAL_A, ["Ринок"]);
  });

  it("без колбека «Дублювати» не показується", () => {
    renderTransactions({
      mono: { realTx: [TODAY_SILPO] },
      storage: { manualExpenses: [MANUAL_A] },
    });
    fireEvent.click(screen.getByRole("button", { name: /Вибрати/ }));
    fireEvent.click(screen.getByText("Ринок А"));
    expect(screen.queryByRole("button", { name: "Дублювати" })).toBeNull();
  });

  it("діапазон дат з аркуша «Фільтри» звужує список і дає чип зі скиданням", async () => {
    renderTransactions({
      mono: { realTx: [SILPO_1, SILPO_2, KAVA] },
    });
    openSearch();
    fireEvent.click(screen.getByRole("button", { name: "Фільтри" }));
    const from = await screen.findByLabelText("З");
    fireEvent.change(from, { target: { value: "2026-06-03" } });
    fireEvent.change(screen.getByLabelText("По"), {
      target: { value: "2026-06-04" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Застосувати" }));

    expect(
      screen.getByRole("button", { name: "Показати весь місяць" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Фільтри · 1" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Показати весь місяць" }),
    );
    expect(
      screen.queryByRole("button", { name: "Показати весь місяць" }),
    ).toBeNull();
  });

  it("дата пізніше за сьогодні і «з» після «по» блокують застосування", async () => {
    renderTransactions({ mono: { realTx: [SILPO_1] } });
    openSearch();
    fireEvent.click(screen.getByRole("button", { name: "Фільтри" }));
    fireEvent.change(await screen.findByLabelText("З"), {
      target: { value: "2026-06-10" },
    });
    fireEvent.change(screen.getByLabelText("По"), {
      target: { value: "2026-06-05" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "«З» має бути не пізніше за «по».",
    );
    fireEvent.change(screen.getByLabelText("З"), {
      target: { value: "2026-06-16" },
    });
    fireEvent.change(screen.getByLabelText("По"), {
      target: { value: "2026-06-20" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Дата не може бути пізнішою за сьогодні.",
    );
    expect(screen.getByRole("button", { name: /^Показати/ })).toBeDisabled();
  });

  it("зберігає фільтр, показує чип, застосовує й видаляє з «Скасувати»", async () => {
    renderTransactions({ mono: { realTx: [SILPO_1, KAVA, SALARY] } });
    fireEvent.click(screen.getByRole("button", { name: "Надходження" }));
    openSearch();
    fireEvent.click(screen.getByRole("button", { name: "Фільтри" }));
    fireEvent.change(await screen.findByLabelText("Назва фільтра"), {
      target: { value: "Великі доходи" },
    });
    fireEvent.change(screen.getByLabelText("Від"), {
      target: { value: "1000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти фільтр" }));
    expect(mockToast.success).toHaveBeenCalledWith(
      "Збережено фільтр «Великі доходи»",
    );
    fireEvent.click(screen.getByRole("button", { name: "Скинути" }));
    fireEvent.click(screen.getByRole("button", { name: /^Показати/ }));

    const apply = screen.getByRole("button", {
      name: "Застосувати фільтр «Великі доходи»",
    });
    expect(apply).toBeInTheDocument();
    expect(
      JSON.parse(localStorage.getItem("finyk_saved_tx_filters_v1") ?? "[]"),
    ).toHaveLength(1);
    fireEvent.click(apply);
    expect(apply).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(
      screen.getByRole("button", { name: "Видалити фільтр «Великі доходи»" }),
    );
    expect(
      screen.queryByRole("button", {
        name: "Застосувати фільтр «Великі доходи»",
      }),
    ).toBeNull();
    const undo = mockToast.show.mock.calls.at(-1);
    expect(undo?.[0]).toBe("Фільтр «Великі доходи» видалено");
    (undo?.[3] as { onClick: () => void }).onClick();
    expect(
      await screen.findByRole("button", {
        name: "Застосувати фільтр «Великі доходи»",
      }),
    ).toBeInTheDocument();
  });

  it("порожній фільтр зберегти не можна", async () => {
    renderTransactions({ mono: { realTx: [SILPO_1] } });
    openSearch();
    fireEvent.click(screen.getByRole("button", { name: "Фільтри" }));
    await screen.findByLabelText("Назва фільтра");
    expect(
      screen.getByRole("button", { name: "Зберегти фільтр" }),
    ).toBeDisabled();
  });

  it("пропозиція повернення: «Так» виключає повернення зі статистики", () => {
    const toggle = vi.fn();
    const spend = mkTx("tx-sp", -50000, "2026-06-01", "Rozetka");
    const refund = mkTx(
      "tx-rf",
      20000,
      "2026-06-04",
      "Повернення коштів Rozetka",
    );
    renderTransactions({
      mono: { realTx: [spend, refund] },
      storage: { toggleExcludeFromStats: toggle },
    });
    expect(
      screen.getByText(/Схоже на повернення за Rozetka 200 ₴/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /^Так, це повернення/ }),
    );
    expect(toggle).toHaveBeenCalledWith("tx-rf");
    expect(mockToast.success).toHaveBeenCalledWith(
      "Повернення не дохід, витрати категорії зменшено.",
    );
  });

  it("«Ні, не пропонувати» ховає картку й памʼятає відповідь", () => {
    const spend = mkTx("tx-sp", -50000, "2026-06-01", "Rozetka");
    const refund = mkTx(
      "tx-rf",
      20000,
      "2026-06-04",
      "Повернення коштів Rozetka",
    );
    renderTransactions({ mono: { realTx: [spend, refund] } });
    fireEvent.click(
      screen.getByRole("button", { name: /^Ні, не пропонувати/ }),
    );
    expect(screen.queryByText(/Схоже на повернення/)).toBeNull();
    expect(
      localStorage.getItem("finyk_refund_suggestion_rejected_v1"),
    ).toContain("tx-sp:tx-rf");
  });
});
