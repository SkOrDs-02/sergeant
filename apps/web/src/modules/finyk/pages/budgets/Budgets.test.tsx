// @vitest-environment jsdom
/**
 * Coverage tests for the Budgets page shell.
 *
 * Budgets composes MonthlyPlanCard + Limits/Goals sections + AddBudgetForm and
 * pulls proactive AI advice via useProactiveAdvice (React Query). We mock
 * @shared/api's chatApi so no network is hit, wrap with QueryClient + Toast
 * providers, and feed plain mono/storage slices. Tests exercise: the loading
 * skeleton, the loaded layout, opening the add-budget form, adding a limit
 * budget (crypto.randomUUID + analytics), and the deep-link focus path that
 * auto-opens the limits section.
 *
 * Money is integer kopiykas (number); time pinned to Europe/Kyiv mid-June.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
import { Budgets } from "./Budgets";
import type { BudgetsMonoSlice, BudgetsStorageSlice } from "./Budgets";
import type { Budget, Transaction } from "@sergeant/finyk-domain/domain/types";
import { __resetBalanceFirstPaintMirrorForTests } from "../../lib/balanceVisibility";

const KYIV = new Date("2026-06-15T09:00:00Z");

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
}

function buildMono(
  overrides: Partial<BudgetsMonoSlice> = {},
): BudgetsMonoSlice {
  return {
    realTx: [],
    loadingTx: false,
    transactions: [],
    ...overrides,
  };
}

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

function renderBudgets(props: Partial<Parameters<typeof Budgets>[0]> = {}) {
  return render(
    <Providers>
      <Budgets mono={buildMono()} storage={buildStorage()} {...props} />
    </Providers>,
  );
}

describe("Budgets page", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(KYIV);
    localStorage.clear();
    vi.clearAllMocks();
  });
  afterEach(() => {
    __resetBalanceFirstPaintMirrorForTests();
    vi.useRealTimers();
  });

  it("після завантаження знаходить ліміт за ID навіть з однаковою категорією", async () => {
    const budgets = ["limit1", "limit2"].map((id, index) => ({
      id,
      type: "limit",
      categoryId: "food",
      limit: index + 100,
    })) as Budget[];
    const view = (ready: boolean) => (
      <Providers>
        <Budgets
          mono={buildMono()}
          storage={buildStorage({
            budgets: ready ? budgets : [],
            storageReady: ready,
          })}
          focusLimitId="limit1"
          focusLimitPeriod="2026-06"
        />
      </Providers>
    );
    const { container, rerender } = render(view(false));
    rerender(view(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(container.querySelectorAll(".ring-2")).toHaveLength(1);
    expect(container.querySelector(".ring-2")?.textContent).toContain("100");
  });
  it("не підсвічує поточний ліміт за посиланням з минулого місяця", async () => {
    const budgets = [
      { id: "limit1", type: "limit", categoryId: "food", limit: 100 },
    ] as Budget[];
    const { container } = renderBudgets({
      storage: buildStorage({ budgets }),
      focusLimitId: "limit1",
      focusLimitPeriod: "2026-05",
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(container.querySelector(".ring-2")).toBeNull();
  });
  it("виділяє ціль без відкриття поповнення", async () => {
    const budgets = [
      {
        id: "g1",
        type: "goal",
        contributions: [],
        name: "Відпустка",
        targetAmount: 500,
        savedAmount: 499,
      },
    ] as Budget[];
    const { container } = renderBudgets({
      storage: buildStorage({ budgets }),
      focusGoalId: "g1",
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(container.querySelector(".ring-2")?.textContent).toContain(
      "Відпустка",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders the loading skeleton when loadingTx and no realTx", () => {
    const { container } = render(
      <Providers>
        <Budgets
          mono={buildMono({ loadingTx: true, realTx: [] })}
          storage={buildStorage()}
        />
      </Providers>,
    );
    expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument();
  });

  it("дає створити ліміт і ціль, коли списки порожні", () => {
    renderBudgets();
    expect(
      screen.getByRole("button", { name: "Додати ліміт" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Додати ціль" }));
    expect(screen.queryByTestId("add-sources")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Скасувати" }),
    ).toBeInTheDocument();
  });

  it("opens the add-budget form on «Ліміт» pick", () => {
    renderBudgets();
    fireEvent.click(screen.getByRole("button", { name: "Додати ліміт" }));
    // form select for category appears
    expect(screen.getByDisplayValue("Обери категорію")).toBeInTheDocument();
  });

  it("delegates the «Підписка» pick to onAddSubscription", () => {
    const onAddSubscription = vi.fn();
    renderBudgets({ onAddSubscription });
    fireEvent.click(screen.getByRole("button", { name: "Додати підписку" }));
    expect(onAddSubscription).toHaveBeenCalledTimes(1);
    // Picking «Підписка» must NOT also open the limit/goal form.
    expect(
      screen.queryByDisplayValue("Обери категорію"),
    ).not.toBeInTheDocument();
  });

  it("renders existing limit budgets in the section", () => {
    const budgets: Budget[] = [
      {
        id: "b1",
        type: "limit",
        categoryId: "food",
        limit: 5000,
      } as unknown as Budget,
    ];
    renderBudgets({ storage: buildStorage({ budgets }) });
    // limits section header renders ("Ліміти")
    expect(screen.getByText(/Ліміти/)).toBeInTheDocument();
  });

  it("adds a limit budget via the form submit", async () => {
    const setBudgets = vi.fn();
    renderBudgets({ storage: buildStorage({ setBudgets }) });
    fireEvent.click(screen.getByRole("button", { name: "Додати ліміт" }));
    // pick category
    fireEvent.change(screen.getByDisplayValue("Обери категорію"), {
      target: { value: "food" },
    });
    // amount field (labelled "Ліміт")
    fireEvent.change(screen.getByLabelText("Ліміт"), {
      target: { value: "3000" },
    });
    // submit the new-limit form
    await act(async () => {
      fireEvent.submit(
        screen.getByRole("form", { name: "Новий ліміт бюджету" }),
      );
    });
    // setBudgets is the updater; called when a valid draft is submitted
    expect(setBudgets).toHaveBeenCalled();
  });

  // Regression (CodeRabbit review on #551): the Kyiv-month clamp added for the
  // plan-vs-fact card must NOT reach limit budgets. `LimitBudget.period` is
  // `month | week | one_time`, and `filterTransactionsForLimitPeriod` applies
  // its own window — a `week` budget viewed early in a month starts on a Monday
  // that belongs to the previous month, so pre-clamping silently understated
  // spend against the limit.
  it("counts previous-month spend inside a week-period limit window", () => {
    // 2026-07-01 is a Wednesday → the Kyiv week started Monday 2026-06-29.
    vi.setSystemTime(new Date("2026-07-01T09:00:00Z"));
    const tx: Transaction = {
      id: "t1",
      // 2026-06-30 — previous calendar month, but inside the current week.
      time: Math.floor(Date.UTC(2026, 5, 30, 9, 0, 0) / 1000),
      amount: -50_000,
      description: "Сільпо",
      mcc: 0,
    } as unknown as Transaction;
    const budgets: Budget[] = [
      {
        id: "b1",
        type: "limit",
        categoryId: "food",
        limit: 1000,
        period: "week",
      } as unknown as Budget,
    ];

    act(() => {
      renderBudgets({
        mono: buildMono({ realTx: [tx] }),
        storage: buildStorage({ budgets, txCategories: { t1: "food" } }),
        focusLimitCategoryId: "food",
      });
    });

    // 500 ₴ from 30 червня counts against the current week's 1000 ₴ limit.
    expect(screen.getByText(/500\s*із/)).toBeInTheDocument();
  });

  it("відкриває порожню суму для вибраної категорії з Головної", () => {
    renderBudgets({ newLimitCategoryId: "food" });
    expect(
      screen.getByText("Вкажи суму ліміту більше нуля."),
    ).toBeInTheDocument();
    expect(document.querySelector('input[id$="-limit-amount"]')).toHaveValue(
      "",
    );
  });
  it("не відкриває форму з невідомою категорією", () => {
    renderBudgets({ newLimitCategoryId: "unknown-deleted-id" });
    expect(document.querySelector('input[id$="-limit-amount"]')).toBeNull();
  });
  it.each([true, false])(
    "чекає на збережені ліміти перед відкриттям форми (груповий ліміт %s)",
    (hasLimit) => {
      const cold = buildStorage({ storageReady: false });
      const { rerender } = renderBudgets({
        newLimitCategoryId: "food",
        storage: cold,
      });
      const amount = () => document.querySelector('input[id$="-limit-amount"]');
      expect(amount()).toBeNull();
      const ready = buildStorage({
        storageReady: true,
        budgets: hasLimit
          ? [
              {
                id: "b1",
                type: "limit",
                categoryId: "restaurant",
                categoryIds: ["restaurant", "food"],
                limit: 1000,
                period: "month",
              } as Budget,
            ]
          : [],
      });
      rerender(
        <Providers>
          <Budgets
            mono={buildMono()}
            storage={ready}
            newLimitCategoryId="food"
          />
        </Providers>,
      );
      if (hasLimit) expect(amount()).toBeNull();
      else expect(amount()).toHaveValue("");
    },
  );

  it("не дублює груповий ліміт", () => {
    const storage = buildStorage({
      budgets: [
        {
          id: "b1",
          type: "limit",
          categoryId: "restaurant",
          categoryIds: ["restaurant", "food"],
          limit: 1000,
          period: "month",
        } as Budget,
      ],
    });
    renderBudgets({ newLimitCategoryId: "food", storage });
    expect(document.querySelector('input[id$="-limit-amount"]')).toBeNull();
  });
  it("renders with realTx data (no skeleton) and stat-based spend", () => {
    const realTx = [
      {
        id: "t1",
        amount: -10000,
        time: Math.floor(KYIV.getTime() / 1000),
        categoryId: "food",
        mcc: 5411,
        description: "Сільпо",
      } as unknown as Transaction,
    ];
    const { container } = render(
      <Providers>
        <Budgets mono={buildMono({ realTx })} storage={buildStorage()} />
      </Providers>,
    );
    expect(
      container.querySelector('[aria-busy="true"]'),
    ).not.toBeInTheDocument();
  });

  it("manual income (kind: income) this month moves factIncome / Plan card progress (fab-and-manual-income spec)", () => {
    // `mono.realTx` deliberately stays empty — Budgets previously read spend
    // ONLY from the bank tx stream, ignoring `storage.manualExpenses`
    // entirely (a pre-existing gap independent of this feature). The merge
    // added alongside manual-income must pick this record up so the Plan
    // card's "Дохід" fact actually moves when a manual salary is logged.
    const manualExpenses = [
      {
        id: "salary-1",
        date: "2026-06-10T12:00:00.000Z",
        description: "Зарплата",
        amount: 4321,
        category: "salary",
        kind: "income" as const,
      },
    ];
    const { container } = renderBudgets({
      storage: buildStorage({ manualExpenses }),
    });
    // The Plan/Fact table (with the "Дохід" row) only renders once the
    // collapsed "Фінплан на місяць" card is expanded.
    fireEvent.click(screen.getByRole("button", { name: /План на місяць/ }));
    // `\s` already covers U+00A0 (non-breaking space) per the JS spec.
    const flatText = (container.textContent ?? "").replace(/\s/g, "");
    expect(flatText).toContain("4321");
  });

  // Regression (browser QA 2026-08-23): a freshly created limit showed
  // «0 / 2000» while the same month already held matching spending. The
  // spend existed BEFORE the budget — hence the seeding order here — and the
  // mismatch came from two category dictionaries: the limit picker offers MCC
  // ids, the manual expense sheet writes manual-taxonomy slugs whose
  // `canonicalId` differs (`cafe → restaurant`, `groceries → food`).
  it("counts spending that predates the limit, including manual-only slugs", () => {
    const manualExpenses = [
      // Seeded first — the limit below is "created" after these exist.
      {
        id: "e1",
        date: "2026-06-05",
        description: "Сільпо",
        amount: 1600,
        category: "food",
      },
      {
        id: "e2",
        // Legacy alias of «Продукти» — same bucket, different slug.
        date: "2026-06-08",
        description: "АТБ",
        amount: 1000,
        category: "groceries",
      },
    ];
    const budgets: Budget[] = [
      {
        id: "b1",
        type: "limit",
        categoryId: "food",
        limit: 2000,
        period: "month",
        // Created "now", i.e. after every expense above.
        createdAt: KYIV.toISOString(),
      } as unknown as Budget,
    ];
    act(() => {
      renderBudgets({
        storage: buildStorage({ budgets, manualExpenses }),
        focusLimitCategoryId: "food",
      });
    });
    expect(screen.getByText(/2\s?600\s*із/)).toBeInTheDocument();
  });

  // PR-F3 (founder-UX audit wave 6, «Чесність показників»): `showBalance`
  // reached `Budgets` but the page never destructured it, so «Приховати
  // суми» on Overview left every money figure on Планування visible one
  // swipe away. Regression-guards the full thread: MonthlyPlanCard's
  // Plan/Fact/Δ grid AND LimitBudgetCard's «витрачено / ліміт» line.
  it("masks Планування money (plan grid + limit card) when showBalance=false", () => {
    const budgets: Budget[] = [
      {
        id: "b1",
        type: "limit",
        categoryId: "food",
        limit: 5000,
      } as unknown as Budget,
    ];
    const { container } = renderBudgets({
      showBalance: false,
      storage: buildStorage({ budgets }),
      focusLimitCategoryId: "food",
    });
    // Expand the monthly-plan card to reach its Plan/Fact/Δ grid.
    fireEvent.click(screen.getByRole("button", { name: /План на місяць/ }));

    const flatText = (container.textContent ?? "").replace(/\s/g, "");
    // Default `monthlyPlan` from `buildStorage` — income 30000 / expense
    // 20000 / savings 5000 — must not leak as formatted numbers anywhere
    // on the page, and the limit's own "0 / 5000" must not either.
    expect(flatText).not.toContain("30000");
    expect(flatText).not.toContain("20000");
    expect(flatText).not.toContain("5000");
    // Both the plan grid and the limit card fall back to the mask glyph.
    expect(screen.getAllByText("••••").length).toBeGreaterThanOrEqual(2);
  });

  // PR-F3 (аудит 2026-09-13, хвиля 6; ревізія 2026-11-17): картка цілі
  // ховала «зібрано / мета», але підпис «Потрібно відкладати: N ₴/міс.» це
  // готовий доменний рядок, і він ішов на екран із сумою.
  it("masks the goal's monthly-need label when showBalance=false", () => {
    const budgets = [
      {
        id: "g1",
        type: "goal",
        name: "Відпустка",
        emoji: "🎯",
        targetAmount: 12345,
        savedAmount: 2345,
        targetDate: "2027-01-01",
        categoryId: "g1",
      },
    ] as unknown as Budget[];
    const { container, unmount } = renderBudgets({
      showBalance: false,
      storage: buildStorage({ budgets }),
    });
    fireEvent.click(screen.getByRole("button", { name: /Деталі цілі/ }));
    expect(
      screen.getByText("Потрібно відкладати: ••••/міс."),
    ).toBeInTheDocument();
    expect(container.textContent ?? "").not.toMatch(/\d\s?₴/);
    unmount();

    renderBudgets({ storage: buildStorage({ budgets }) });
    fireEvent.click(screen.getByRole("button", { name: /Деталі цілі/ }));
    expect(
      screen.getByText(/^Потрібно відкладати: \d[\d\s]* ₴\/міс\.$/),
    ).toBeInTheDocument();
  });

  // Same page with showBalance defaulted to `true` (the pre-fix behaviour)
  // must keep showing real numbers — guards against a mask that always
  // fires regardless of the prop.
  it("shows real money on Планування when showBalance=true (default)", () => {
    const budgets: Budget[] = [
      {
        id: "b1",
        type: "limit",
        categoryId: "food",
        limit: 5000,
      } as unknown as Budget,
    ];
    const { container } = renderBudgets({
      storage: buildStorage({ budgets }),
      focusLimitCategoryId: "food",
    });
    fireEvent.click(screen.getByRole("button", { name: /План на місяць/ }));
    const flatText = (container.textContent ?? "").replace(/\s/g, "");
    expect(flatText).toContain("30000");
    expect(screen.queryByText("••••")).not.toBeInTheDocument();
  });

  it("counts a manual `cafe` expense against a «Кафе та ресторани» limit", () => {
    const manualExpenses = [
      {
        id: "e1",
        date: "2026-06-05",
        description: "Кава",
        amount: 850,
        category: "cafe",
      },
    ];
    const budgets: Budget[] = [
      {
        id: "b1",
        type: "limit",
        categoryId: "restaurant",
        limit: 1000,
        period: "month",
        createdAt: KYIV.toISOString(),
      } as unknown as Budget,
    ];
    act(() => {
      renderBudgets({
        storage: buildStorage({ budgets, manualExpenses }),
        focusLimitCategoryId: "restaurant",
      });
    });
    expect(screen.getByText(/850\s*із/)).toBeInTheDocument();
  });
});
