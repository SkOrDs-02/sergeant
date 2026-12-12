// @vitest-environment jsdom
/**
 * Стан «Операцій» у параметрах URL (звіт 2026-11-29): місяць, пошук, фільтри
 * переживають розмонтування сторінки і відновлюються «Назад». Без роутера
 * хук працює як раніше (покривають решту `useTransactionFilters.*.test`).
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { useTransactionFilters } from "./useTransactionFilters";

vi.mock("../../hooks/useFinykStatTransactions", () => ({
  useFinykMirrorTransactions: () => [],
}));

function params(
  overrides: Partial<Parameters<typeof useTransactionFilters>[0]> = {},
) {
  return {
    realTx: [],
    historyTx: [],
    loadingTx: false,
    loadingHistory: false,
    manualExpenses: [],
    accounts: [],
    hiddenTxIds: [],
    excludedTxIds: new Set<string>(),
    txSplits: {},
    txCategories: {},
    customCategories: [],
    fetchMonth: vi.fn(() => Promise.resolve(undefined)),
    categoryFilter: null,
    dayFilter: null,
    ...overrides,
  };
}

function useFiltersWithRouter(p: Parameters<typeof useTransactionFilters>[0]) {
  const filters = useTransactionFilters(p);
  const location = useLocation();
  const navigate = useNavigate();
  return { filters, search: location.search, navigate };
}

function wrapper(entry: string) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>;
  };
}

describe("useTransactionFilters: параметри URL", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-06-15T09:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("стартує з місяця, пошуку й фільтрів з адреси, не чіпає чужі параметри", () => {
    const fetchMonth = vi.fn(() => Promise.resolve(undefined));
    const { result } = renderHook(
      () => useFiltersWithRouter(params({ fetchMonth })),
      {
        wrapper: wrapper(
          "/finyk/transactions?date=today&m=2026-03&q=сільпо&f=expense&hidden=1&min=10000&acc=cash_on_hand",
        ),
      },
    );
    const f = result.current.filters;
    expect(f.selMonth).toEqual({ year: 2026, month: 2 });
    expect(f.searchQuery).toBe("сільпо");
    expect(f.filter).toBe("expense");
    expect(f.showHidden).toBe(true);
    expect(f.advancedFilters).toMatchObject({
      minKop: 10000,
      accountKey: "cash_on_hand",
    });
    // Історію минулого місяця підтягуємо, бо `goMonth` тут не проходив.
    expect(fetchMonth).toHaveBeenCalledWith(2026, 2);
    expect(result.current.search).toContain("date=today");
  });

  it("зміна пошуку й місяця пишеться в адресу, чужий ?date= лишається", () => {
    const { result } = renderHook(() => useFiltersWithRouter(params()), {
      wrapper: wrapper("/finyk/transactions?date=today"),
    });
    act(() => result.current.filters.setSearchQuery("кава"));
    expect(new URLSearchParams(result.current.search).get("q")).toBe("кава");
    act(() => result.current.filters.goMonth(-1));
    const sp = new URLSearchParams(result.current.search);
    expect(sp.get("m")).toBe("2026-05");
    expect(sp.get("q")).toBe("кава");
    expect(sp.get("date")).toBe("today");
    // Очищення повертає чисту адресу.
    act(() => {
      result.current.filters.goMonth(1);
      result.current.filters.setSearchQuery("");
    });
    expect(result.current.search).toBe("?date=today");
  });

  it("«Назад» після зміни місяця повертає попередній місяць у стані", () => {
    const { result } = renderHook(() => useFiltersWithRouter(params()), {
      wrapper: wrapper("/finyk/transactions"),
    });
    act(() => result.current.filters.goMonth(-1));
    expect(result.current.filters.selMonth).toEqual({ year: 2026, month: 4 });
    act(() => {
      void result.current.navigate(-1);
    });
    expect(result.current.filters.selMonth).toEqual({ year: 2026, month: 5 });
    expect(result.current.search).toBe("");
  });

  it("швидкий набір не втрачає символів: власні записи не повертаються зі стану URL", () => {
    const { result } = renderHook(() => useFiltersWithRouter(params()), {
      wrapper: wrapper("/finyk/transactions"),
    });
    act(() => result.current.filters.setSearchQuery("с"));
    act(() => result.current.filters.setSearchQuery("си"));
    act(() => result.current.filters.setSearchQuery("сир"));
    expect(result.current.filters.searchQuery).toBe("сир");
    expect(new URLSearchParams(result.current.search).get("q")).toBe("сир");
  });

  it("некоректний або майбутній місяць в адресі ігнорується", () => {
    const { result } = renderHook(() => useFiltersWithRouter(params()), {
      wrapper: wrapper("/finyk/transactions?m=2099-01"),
    });
    expect(result.current.filters.selMonth).toEqual({ year: 2026, month: 5 });
  });

  it("невідомий `f` в адресі ігнорується, відомі категорії (включно з власними) приймаються", () => {
    const { result: bad } = renderHook(() => useFiltersWithRouter(params()), {
      wrapper: wrapper("/finyk/transactions?f=zzz"),
    });
    expect(bad.current.filters.filter).toBe("all");
    const { result: builtIn } = renderHook(
      () => useFiltersWithRouter(params()),
      { wrapper: wrapper("/finyk/transactions?f=food") },
    );
    expect(builtIn.current.filters.filter).toBe("food");
    const { result: custom } = renderHook(
      () =>
        useFiltersWithRouter(
          params({ customCategories: [{ id: "custom_x", label: "Моя" }] }),
        ),
      { wrapper: wrapper("/finyk/transactions?f=custom_x") },
    );
    expect(custom.current.filters.filter).toBe("custom_x");
  });

  it("дрил-даун з «Року»: у URL діапазон і категорія, майбутній місяць не пишеться", () => {
    const { result } = renderHook(
      () =>
        useFiltersWithRouter(
          params({
            categoryFilter: "food",
            // Кінець року - грудень (1-based), а зараз червень.
            categoryMonth: { year: 2026, month: 12 },
            categoryRange: { fromKey: "2026-01-01", toKey: "2026-12-31" },
          }),
        ),
      { wrapper: wrapper("/finyk/transactions") },
    );
    const sp = new URLSearchParams(result.current.search);
    expect(sp.get("f")).toBe("food");
    expect(sp.get("from")).toBe("2026-01-01");
    expect(sp.get("to")).toBe("2026-12-31");
    expect(sp.has("m")).toBe(false);
    expect(result.current.filters.selMonth).toEqual({ year: 2026, month: 5 });
  });

  it("перезавантаження з `from`/`to` в адресі відновлює діапазон", () => {
    const { result } = renderHook(() => useFiltersWithRouter(params()), {
      wrapper: wrapper(
        "/finyk/transactions?f=food&from=2026-01-01&to=2026-12-31",
      ),
    });
    expect(result.current.filters.rangeFilter).toEqual({
      fromKey: "2026-01-01",
      toKey: "2026-12-31",
    });
    // Перехід на інший місяць скасовує діапазон й прибирає його з адреси.
    act(() => result.current.filters.goMonth(-1));
    const sp = new URLSearchParams(result.current.search);
    expect(sp.has("from")).toBe(false);
    expect(sp.has("to")).toBe(false);
    expect(result.current.filters.rangeFilter).toBeNull();
  });
});
