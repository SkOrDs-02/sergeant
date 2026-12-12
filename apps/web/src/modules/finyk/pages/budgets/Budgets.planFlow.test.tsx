// @vitest-environment jsdom
/**
 * Регресії пакета W3 «План: ліміти, цілі, план місяця» на рівні сторінки:
 * точні копійки в таблиці «План на місяць», одноразове розгортання «Лімітів»
 * з `?cat=`, фокус на формі та реакція на «Додати».
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useSearchParams } from "react-router-dom";
import type { ReactNode } from "react";

vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return {
    ...actual,
    chatApi: { send: vi.fn(async () => ({ text: "AI порада" })) },
  };
});

import { ToastProvider } from "@shared/hooks/useToast";
import { ToastContainer } from "@shared/components/ui/Toast";
import { Budgets } from "./Budgets";
import type { BudgetsMonoSlice, BudgetsStorageSlice } from "./Budgets";
import type { Budget } from "@sergeant/finyk-domain/domain/types";

const KYIV = new Date("2026-06-15T09:00:00Z");

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        {children}
        <ToastContainer />
      </ToastProvider>
    </QueryClientProvider>
  );
}

const mono: BudgetsMonoSlice = {
  realTx: [],
  loadingTx: false,
  transactions: [],
};

function buildStorage(
  overrides: Partial<BudgetsStorageSlice> = {},
): BudgetsStorageSlice {
  return {
    budgets: [],
    setBudgets: vi.fn(),
    excludedTxIds: new Set<string>(),
    monthlyPlan: { income: 30000, expense: 20000, savings: 5000 },
    setMonthlyPlan: vi.fn(),
    txCategories: {},
    txSplits: {},
    customCategories: [],
    subscriptions: [],
    manualDebts: [],
    receivables: [],
    ...overrides,
  };
}

function openAdd(row: RegExp) {
  act(() => {
    fireEvent.click(
      within(screen.getByTestId("corner-action")).getByRole("button", {
        name: "Додати",
      }),
    );
  });
  act(() => {
    fireEvent.click(
      within(screen.getByTestId("add-sources")).getByRole("button", {
        name: row,
      }),
    );
  });
}

const foodLimit = {
  id: "b1",
  type: "limit",
  categoryId: "food",
  limit: 5000,
} as unknown as Budget;

describe("Budgets: план місяця з точних копійок", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(KYIV);
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("Δ і накопичення рахуються з копійок, а не з округлених гривень", () => {
    const { container } = render(
      <Providers>
        <Budgets
          mono={mono}
          storage={buildStorage({
            monthlyPlan: { income: 0, expense: 2000.6, savings: 3000.7 },
            manualExpenses: [
              {
                id: "e1",
                date: "2026-06-10T12:00:00.000Z",
                description: "Кава",
                amount: 250.3,
                category: "cafe",
              },
              {
                id: "i1",
                date: "2026-06-10T12:00:00.000Z",
                description: "Підробіток",
                amount: 3000.7,
                category: "salary",
                kind: "income" as const,
              },
            ],
          })}
        />
      </Providers>,
    );
    fireEvent.click(screen.getByRole("button", { name: /План на місяць/ }));
    const text = (container.textContent ?? "").replace(/\s/g, "");
    // План витрат 2000,60 − факт 250,30 = −1750,30 → «−1 750», не «−1 751».
    expect(text).toContain("−1750");
    expect(text).not.toContain("−1751");
    // Накопичення 3000,70 − 250,30 = 2750,40 → «+2 750», не «+2 751».
    expect(text).toContain("+2750");
    expect(text).not.toContain("+2751");
  });
});

describe("Budgets: deep-link ?cat= і форма додавання", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(KYIV);
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function RoutedBudgets() {
    const [params] = useSearchParams();
    const location = useLocation();
    return (
      <>
        <span data-testid="search">{location.search}</span>
        <Budgets
          mono={mono}
          storage={buildStorage({ budgets: [foodLimit] })}
          focusLimitCategoryId={params.get("cat")}
        />
      </>
    );
  }

  it("розгортає «Ліміти» один раз, прибирає cat з URL і дає згорнути секцію", () => {
    render(
      <Providers>
        <MemoryRouter initialEntries={["/finyk/budgets?cat=food&x=1"]}>
          <RoutedBudgets />
        </MemoryRouter>
      </Providers>,
    );
    const header = screen.getByRole("button", { name: /Ліміти/ });
    expect(header).toHaveAttribute("aria-expanded", "true");
    // `cat` прибрано, інші параметри лишились.
    expect(screen.getByTestId("search").textContent).toBe("?x=1");

    fireEvent.click(header);
    expect(screen.getByRole("button", { name: /Ліміти/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("без роутера секція теж розгортається лише раз", () => {
    render(
      <Providers>
        <Budgets
          mono={mono}
          storage={buildStorage({ budgets: [foodLimit] })}
          focusLimitCategoryId="food"
        />
      </Providers>,
    );
    const header = screen.getByRole("button", { name: /Ліміти/ });
    expect(header).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(header);
    expect(screen.getByRole("button", { name: /Ліміти/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("при відкритті форми прокручує до неї й ставить фокус на перше поле", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(
      <Providers>
        <Budgets mono={mono} storage={buildStorage()} />
      </Providers>,
    );
    openAdd(/^Ліміт/);
    expect(scrollIntoView).toHaveBeenCalled();
    const form = screen.getByRole("form", { name: "Новий ліміт бюджету" });
    expect(form.contains(document.activeElement)).toBe(true);
  });

  it("після «Додати» розгортає секцію й показує тост", async () => {
    render(
      <Providers>
        <Budgets mono={mono} storage={buildStorage()} />
      </Providers>,
    );
    expect(localStorage.getItem("finyk_budgets_limits_open_v1")).not.toBe(
      "true",
    );
    openAdd(/^Ліміт/);
    fireEvent.change(screen.getByDisplayValue("Обери категорію"), {
      target: { value: "food" },
    });
    fireEvent.change(screen.getByLabelText("Ліміт"), {
      target: { value: "3000" },
    });
    await act(async () => {
      fireEvent.submit(
        screen.getByRole("form", { name: "Новий ліміт бюджету" }),
      );
    });
    expect(localStorage.getItem("finyk_budgets_limits_open_v1")).toBe("true");
    expect(screen.getByText("Ліміт додано.")).toBeInTheDocument();
  });
});
