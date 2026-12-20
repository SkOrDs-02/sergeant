// @vitest-environment jsdom
/**
 * Coverage tests for the Analytics page.
 *
 * Analytics receives `mono` + `storage` adapters as props, so we drive it with
 * plain stubs — no providers needed. We mock the lazy CategoryBars so the
 * Suspense boundary resolves synchronously, and verify: initial render,
 * month navigation (prev/next + disabled next on current month), prior-month
 * fetch + comparison section, fetch-error + retry, manual-expense merge, and
 * the empty-state branches.
 *
 * Money is integer kopiykas (number); time pinned to Europe/Kyiv.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { Analytics } from "./Analytics";
import type { AnalyticsProps } from "./Analytics";
import { hasViewedFinykAnalytics } from "../../../core/onboarding/useChecklistSignals";

// Mock the lazy chart so Suspense resolves immediately and we don't pull recharts.
vi.mock("../components/charts/lazy", () => ({
  CategoryBars: ({ data = [] }: { data?: { spent: number }[] }) => (
    <div data-testid="category-bars">
      bars total {data.reduce((sum, d) => sum + d.spent, 0)}
    </div>
  ),
  // Розріз «За рахунками» тут лише кнопка фільтра: самі рядки покриває
  // `AccountBars.test.tsx`, а цей набір перевіряє, що фільтр звужує сторінку.
  AccountBars: ({
    onSelect,
    transactions = [],
  }: {
    onSelect: (accountKey: string | null) => void;
    transactions?: unknown[];
  }) => (
    <button type="button" onClick={() => onSelect("cash_on_hand")}>
      only-cash {transactions.length}
    </button>
  ),
  // «За тегами» так само: рядки покриває `TagBars.test.tsx`.
  TagBars: ({
    onSelect,
    transactions = [],
  }: {
    onSelect: (tagKey: string | null) => void;
    transactions?: unknown[];
  }) => (
    <button type="button" onClick={() => onSelect("відпустка")}>
      only-vacation {transactions.length}
    </button>
  ),
}));

const KYIV = new Date("2026-06-15T09:00:00Z"); // mid-June 2026, Kyiv-local

function mkTx(id: string, amount: number, time: number): Transaction {
  return {
    id,
    amount,
    time,
    description: id === "merch" ? "Сільпо" : "tx",
    mcc: 5411,
    categoryId: "food",
  } as unknown as Transaction;
}

function buildMono(
  overrides: Partial<AnalyticsProps["mono"]> = {},
): AnalyticsProps["mono"] {
  return {
    realTx: [],
    loadingTx: false,
    fetchMonth: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

function buildStorage(
  overrides: Partial<AnalyticsProps["storage"]> = {},
): AnalyticsProps["storage"] {
  return {
    excludedTxIds: new Set<string>(),
    txSplits: {},
    manualExpenses: [],
    ...overrides,
  };
}

describe("Analytics page", () => {
  beforeEach(() => {
    // shouldAdvanceTime lets RTL's waitFor/findBy polling (real-timer based)
    // proceed while the system clock stays pinned to mid-June 2026 (Kyiv).
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(KYIV);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    // Відмітка живе в localStorage, тож без прибирання наступний тест
    // побачив би її від попереднього і залежав би від порядку.
    localStorage.clear();
  });

  // Знахідка рев'ю до PR #1106. Відмітка «аналітику переглянуто» спершу
  // стояла на тапі в хабі, ПЕРЕД навігацією, — і брехала: диспатч не
  // доносить `action` до сторінки, тож Фінік відкривався на огляді, а
  // крок чекліста засувався назавжди. Доказом є сам екран, і саме це
  // тут перевіряється — не виклик стаба, а наслідок, тим самим
  // предикатом, яким чекліст потім читає стан.
  it("latches the checklist signal when the analytics screen actually mounts", async () => {
    expect(hasViewedFinykAnalytics()).toBe(false);
    await act(async () => {
      render(<Analytics mono={buildMono()} storage={buildStorage()} />);
    });
    expect(hasViewedFinykAnalytics()).toBe(true);
  });

  it("renders the section headings and current month", async () => {
    await act(async () => {
      render(<Analytics mono={buildMono()} storage={buildStorage()} />);
    });
    // Порожній місяць: підсумку з трьох нулів немає, лишається один стан.
    expect(screen.queryByText("Підсумок місяця")).toBeNull();
    expect(screen.getByText("Категорії")).toBeInTheDocument();
    // Без витрат один порожній стан на вкладку: секції продавців немає.
    expect(screen.queryByText("Найбільші отримувачі")).toBeNull();
    expect(screen.getAllByText("Цього місяця витрат ще немає.")).toHaveLength(
      1,
    );
  });

  it("disables the next-month button while on the current month", async () => {
    await act(async () => {
      render(<Analytics mono={buildMono()} storage={buildStorage()} />);
    });
    expect(screen.getByLabelText("Наступний місяць")).toBeDisabled();
  });

  it("navigates to the previous month and fetches it from the server", async () => {
    const fetchMonth = vi.fn().mockResolvedValue([]);
    await act(async () => {
      render(
        <Analytics mono={buildMono({ fetchMonth })} storage={buildStorage()} />,
      );
    });
    // mount fires prev-month fetch already (for May); navigate to May
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Попередній місяць"));
    });
    // now on May → next becomes enabled
    expect(screen.getByLabelText("Наступний місяць")).not.toBeDisabled();
    // fetchMonth was called for the prior-month comparison and/or selected month
    expect(fetchMonth).toHaveBeenCalled();
  });

  it("navigates back to the next month", async () => {
    await act(async () => {
      render(<Analytics mono={buildMono()} storage={buildStorage()} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Попередній місяць"));
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Наступний місяць"));
    });
    // back to current month — next disabled again
    expect(screen.getByLabelText("Наступний місяць")).toBeDisabled();
  });

  it("renders category bars when there is category distribution", async () => {
    const now = Math.floor(KYIV.getTime() / 1000);
    const realTx = [mkTx("a", -10000, now), mkTx("b", -5000, now)];
    await act(async () => {
      render(
        <Analytics mono={buildMono({ realTx })} storage={buildStorage()} />,
      );
    });
    expect(await screen.findByTestId("category-bars")).toBeInTheDocument();
  });

  it("renders skeleton placeholders while current-month transactions load", async () => {
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(
        <Analytics
          mono={buildMono({ loadingTx: true })}
          storage={buildStorage()}
        />,
      ));
    });

    expect(screen.queryByText("Цього місяця витрат ще немає.")).toBeNull();
    expect(
      container.querySelectorAll('[class*="animate-pulse"]').length,
    ).toBeGreaterThanOrEqual(5);
  });

  it("keeps a failed background fetch of the prior month off the page", async () => {
    // The prior month is fetched only to feed the «Порівняння» section. Its
    // failure used to paint a page-wide «Не вдалось завантажити транзакції»
    // over a current month that had loaded perfectly (browser QA 2026-08-23).
    const fetchMonth = vi.fn().mockRejectedValue(new Error("net"));
    await act(async () => {
      render(
        <Analytics mono={buildMono({ fetchMonth })} storage={buildStorage()} />,
      );
    });
    await waitFor(() => expect(fetchMonth).toHaveBeenCalled());
    expect(
      screen.queryByText("Не вдалось завантажити операції"),
    ).not.toBeInTheDocument();
  });

  it("shows a fetch error for the selected month and stops retrying by itself", async () => {
    const fetchMonth = vi.fn().mockRejectedValue(new Error("net"));
    // Regression: in the app `mono` is a FRESH object on every render
    // (`useMonobankWebhook` returns an object literal, `useUnifiedFinanceData`
    // repackages it), so a fetch effect keyed on `mono` re-fired on every
    // state update: reject → setState → render → reject… The banner never
    // settled and «Повторити» looked dead because a new failing attempt
    // landed milliseconds later. Re-rendering with a new `mono` here models
    // exactly that; the failed month must not be re-fetched on its own.
    let rerender!: ReturnType<typeof render>["rerender"];
    await act(async () => {
      ({ rerender } = render(
        <Analytics mono={buildMono({ fetchMonth })} storage={buildStorage()} />,
      ));
    });
    // Navigate to May — now the failing month IS the selected one.
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Попередній місяць"));
    });
    await waitFor(() => {
      expect(
        screen.getByText("Не вдалось завантажити операції"),
      ).toBeInTheDocument();
    });
    const callsAfterFailure = fetchMonth.mock.calls.length;
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        rerender(
          <Analytics
            mono={buildMono({ fetchMonth })}
            storage={buildStorage()}
          />,
        );
      });
    }
    expect(fetchMonth.mock.calls.length).toBe(callsAfterFailure);
  });

  it("re-runs the failed read on retry and clears the error on success", async () => {
    const fetchMonth = vi
      .fn()
      .mockRejectedValueOnce(new Error("net"))
      .mockResolvedValue([]);
    await act(async () => {
      render(
        <Analytics mono={buildMono({ fetchMonth })} storage={buildStorage()} />,
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Попередній місяць"));
    });
    await waitFor(() => {
      expect(
        screen.getByText("Не вдалось завантажити операції"),
      ).toBeInTheDocument();
    });
    const before = fetchMonth.mock.calls.length;
    await act(async () => {
      fireEvent.click(screen.getByText("Повторити"));
    });
    // The button must actually re-run the read, not just hide the banner.
    await waitFor(() =>
      expect(fetchMonth.mock.calls.length).toBeGreaterThan(before),
    );
    await waitFor(() => {
      expect(
        screen.queryByText("Не вдалось завантажити операції"),
      ).not.toBeInTheDocument();
    });
  });

  it("renders the empty state (not an error) when no bank is connected", async () => {
    // `fetchMonth` rejects with this exact message for a user who never
    // linked a bank. Treating it as a load failure left a permanent red
    // banner on a manual-expenses-only account, and «Повторити» could never
    // clear it because every retry failed the same way.
    const fetchMonth = vi
      .fn()
      .mockRejectedValue(new Error("monobank not connected"));
    await act(async () => {
      render(
        <Analytics mono={buildMono({ fetchMonth })} storage={buildStorage()} />,
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Попередній місяць"));
    });
    await waitFor(() => expect(fetchMonth).toHaveBeenCalled());
    expect(
      screen.queryByText("Не вдалось завантажити операції"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText("За цей період витрат немає.")).toHaveLength(1);
  });

  it("clamps the bank slice to the selected month (mirror-overlay leak)", async () => {
    // `mono.realTx` — це `overlayTransactions`: коли мережевий зріз місяця
    // порожній (холодний старт, перше число), він підставляє ВЕСЬ SQLite-
    // mirror. Відколи `fetchMonth` backfill-ить дзеркало історією, сюди
    // потрапляє кожен синхронізований місяць, і «Підсумок місяця» показував
    // би суму за весь час. Ручні витрати вже клампились — банківські ні.
    const june = Math.floor(KYIV.getTime() / 1000);
    const may = Math.floor(new Date("2026-05-20T09:00:00Z").getTime() / 1000);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({
            realTx: [mkTx("june", -10000, june), mkTx("may", -900000, may)],
          })}
          storage={buildStorage()}
        />,
      );
    });
    // Лише червневі 100 грн у розподілі — травневі 9 000 грн поза вікном.
    expect(await screen.findByTestId("category-bars")).toHaveTextContent(
      "bars total 100",
    );
  });

  it("merges manual expenses for the selected month", async () => {
    const manualExpenses = [
      {
        id: "m1",
        amount: 200,
        date: "2026-06-10",
        description: "manual",
        category: "food",
      },
    ];
    await act(async () => {
      render(
        <Analytics
          mono={buildMono()}
          storage={buildStorage({
            manualExpenses: manualExpenses as unknown as NonNullable<
              AnalyticsProps["storage"]["manualExpenses"]
            >,
          })}
        />,
      );
    });
    // manual expense produces category distribution → bars render
    expect(await screen.findByTestId("category-bars")).toBeInTheDocument();
  });

  it("фільтр рахунку лишає в підсумку лише готівкові витрати (Р4.2)", async () => {
    const manualExpenses = [
      {
        id: "cash",
        amount: 200,
        date: "2026-06-10T10:00:00.000Z",
        category: "food",
        account: "cash",
      },
      {
        id: "none",
        amount: 50,
        date: "2026-06-10T10:00:00.000Z",
        category: "food",
      },
    ];
    await act(async () => {
      render(
        <Analytics
          mono={buildMono()}
          storage={buildStorage({
            manualExpenses: manualExpenses as unknown as NonNullable<
              AnalyticsProps["storage"]["manualExpenses"]
            >,
          })}
        />,
      );
    });
    expect(await screen.findByTestId("category-bars")).toHaveTextContent(
      "bars total 250",
    );
    fireEvent.click(screen.getByRole("button", { name: /^only-cash/ }));
    expect(screen.getByTestId("category-bars")).toHaveTextContent(
      "bars total 200",
    );
  });

  it("фільтр тегу звужує підсумок і працює поверх фільтра рахунку (Р6.4)", async () => {
    const manualExpenses = [
      {
        id: "a",
        amount: 200,
        date: "2026-06-10T10:00:00.000Z",
        category: "food",
        account: "cash",
      },
      {
        id: "b",
        amount: 50,
        date: "2026-06-10T10:00:00.000Z",
        category: "food",
      },
      {
        id: "c",
        amount: 30,
        date: "2026-06-10T10:00:00.000Z",
        category: "food",
        account: "cash",
      },
    ];
    await act(async () => {
      render(
        <Analytics
          mono={buildMono()}
          storage={buildStorage({
            manualExpenses: manualExpenses as unknown as NonNullable<
              AnalyticsProps["storage"]["manualExpenses"]
            >,
            txTags: {
              manual_a: ["Відпустка"],
              manual_b: ["відпустка", "ремонт"],
            },
          })}
        />,
      );
    });
    expect(await screen.findByTestId("category-bars")).toHaveTextContent(
      "bars total 280",
    );
    fireEvent.click(screen.getByRole("button", { name: /^only-vacation/ }));
    expect(screen.getByTestId("category-bars")).toHaveTextContent(
      "bars total 250",
    );
    fireEvent.click(screen.getByRole("button", { name: /^only-cash/ }));
    expect(screen.getByTestId("category-bars")).toHaveTextContent(
      "bars total 200",
    );
  });

  it("фільтр тегу звужує «За рахунками», а фільтр рахунку звужує «За тегами»", async () => {
    const manualExpenses = [
      {
        id: "a",
        amount: 200,
        date: "2026-06-10T10:00:00.000Z",
        category: "food",
        account: "cash",
      },
      {
        id: "b",
        amount: 50,
        date: "2026-06-10T10:00:00.000Z",
        category: "food",
      },
      {
        id: "c",
        amount: 30,
        date: "2026-06-10T10:00:00.000Z",
        category: "food",
        account: "cash",
      },
    ];
    await act(async () => {
      render(
        <Analytics
          mono={buildMono()}
          storage={buildStorage({
            manualExpenses: manualExpenses as unknown as NonNullable<
              AnalyticsProps["storage"]["manualExpenses"]
            >,
            txTags: { manual_a: ["Відпустка"], manual_b: ["відпустка"] },
          })}
        />,
      );
    });
    const accountBlock = await screen.findByRole("button", {
      name: /^only-cash/,
    });
    const tagBlock = screen.getByRole("button", { name: /^only-vacation/ });
    expect(accountBlock).toHaveTextContent("only-cash 3");
    expect(tagBlock).toHaveTextContent("only-vacation 3");

    fireEvent.click(tagBlock);
    // Рахунки бачать лише операції з тегом, але свій рядок вибору тег зберігає.
    expect(accountBlock).toHaveTextContent("only-cash 2");
    expect(tagBlock).toHaveTextContent("only-vacation 3");

    fireEvent.click(accountBlock);
    expect(tagBlock).toHaveTextContent("only-vacation 2");
    expect(accountBlock).toHaveTextContent("only-cash 2");
  });

  it("показує помилку завантаження банку навіть коли в місяці є ручна витрата", async () => {
    // Регресія WF-6 (аудит 2026-09-16): банер і єдина кнопка «Повторити»
    // гейтились на ОБʼЄДНАНОМУ зрізі (банк + ручні витрати), тож одна
    // ручна витрата ховала збій читання банку. `ensureMonth` навмисно не
    // перезапускає впалий місяць сам, а ретрай живе всередині прихованого
    // банера — стан ставав невідновним до перемикання місяця чи релоаду,
    // а підсумок місяця тихо занижувався до самих ручних витрат.
    const fetchMonth = vi.fn().mockRejectedValue(new Error("net"));
    const manualExpenses = [
      {
        id: "m1",
        amount: 200,
        date: "2026-05-10",
        description: "manual",
        category: "food",
      },
    ];
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({ fetchMonth })}
          storage={buildStorage({
            manualExpenses: manualExpenses as unknown as NonNullable<
              AnalyticsProps["storage"]["manualExpenses"]
            >,
          })}
        />,
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Попередній місяць"));
    });
    await waitFor(() => {
      expect(
        screen.getByText("Не вдалось завантажити операції"),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Повторити")).toBeInTheDocument();
  });

  it("renders the comparison section when a prior month has data", async () => {
    const now = Math.floor(KYIV.getTime() / 1000);
    // May 2026 timestamp (prev month)
    const mayTs = Math.floor(new Date("2026-05-01T09:00:00Z").getTime() / 1000);
    const fetchMonth = vi.fn().mockResolvedValue([mkTx("prev", -30000, mayTs)]);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({ realTx: [mkTx("cur", -10000, now)], fetchMonth })}
          storage={buildStorage()}
        />,
      );
    });
    await waitFor(() => {
      expect(
        screen.getByText(/^Порівняння з попереднім місяцем/),
      ).toBeInTheDocument();
    });
  });

  // PR-F3 (founder-UX audit wave 6, «Чесність показників»): `Analytics`
  // never accepted `showBalance` at all — the Overview toggle that hides
  // money left every figure here (summary, comparison, top merchants)
  // visible one swipe away. `CategoryBars` is mocked above, so its own
  // masking is covered separately in `CategoryBars.test.tsx`.
  it("masks Summary, Comparison, and Merchant amounts when showBalance=false", async () => {
    const now = Math.floor(KYIV.getTime() / 1000);
    const mayTs = Math.floor(new Date("2026-05-01T09:00:00Z").getTime() / 1000);
    const fetchMonth = vi.fn().mockResolvedValue([mkTx("prev", -30000, mayTs)]);
    let container: HTMLElement | null = null;
    await act(async () => {
      ({ container } = render(
        <Analytics
          mono={buildMono({ realTx: [mkTx("cur", -10000, now)], fetchMonth })}
          storage={buildStorage()}
          showBalance={false}
        />,
      ));
    });
    await waitFor(() => {
      expect(
        screen.getByText(/^Порівняння з попереднім місяцем/),
      ).toBeInTheDocument();
    });
    // Summary (spent/income/balance) + comparison (2 rows) + merchant list
    // (1 entry) — at least 3 distinct amounts fall back to the mask glyph.
    expect(screen.getAllByText("••••").length).toBeGreaterThanOrEqual(3);
    // Ревізія 2026-11-17: лічильник масок не помічав, коли одна з поверхонь
    // (підсумок) знову друкувала суму, бо масок і без неї було три. Сума
    // з «₴» не має лишитись ніде на сторінці.
    expect(container!.textContent ?? "").not.toMatch(/\d\s?₴/);
  });

  it("shows real Summary/Comparison/Merchant amounts when showBalance=true (default)", async () => {
    const now = Math.floor(KYIV.getTime() / 1000);
    const mayTs = Math.floor(new Date("2026-05-01T09:00:00Z").getTime() / 1000);
    const fetchMonth = vi.fn().mockResolvedValue([mkTx("prev", -30000, mayTs)]);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({ realTx: [mkTx("cur", -10000, now)], fetchMonth })}
          storage={buildStorage()}
        />,
      );
    });
    await waitFor(() => {
      expect(
        screen.getByText(/^Порівняння з попереднім місяцем/),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText("••••")).not.toBeInTheDocument();
  });

  // Р4 спеки аналітики v2 (сліпий замір 2026-09-24): «+946 %» проти
  // місяця з одним записом на 75 ₴ читалось як дефект. Мізерна база дає
  // абсолютну дельту, відсутній місяць — чесний рядок.
  it("shows an absolute delta instead of a percent when the prior month is under 10% of this one", async () => {
    const now = Math.floor(KYIV.getTime() / 1000);
    const mayTs = Math.floor(new Date("2026-05-01T09:00:00Z").getTime() / 1000);
    // 75 ₴ у травні проти 2 593 ₴ у червні.
    const fetchMonth = vi.fn().mockResolvedValue([mkTx("prev", -7_500, mayTs)]);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({ realTx: [mkTx("cur", -259_300, now)], fetchMonth })}
          storage={buildStorage()}
        />,
      );
    });
    await waitFor(() => {
      expect(
        screen.getByText(/^Порівняння з попереднім місяцем/),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    const comparisonCard = screen.getByText(/^Порівняння з попереднім місяцем/)
      .parentElement as HTMLElement;
    expect(within(comparisonCard).getByText(/2\s?518/)).toBeInTheDocument();
  });

  // Р12: дельта по категорії. Таблиця показує її завжди в гривнях (рішення
  // власника 2026-10-01): обидві суми вже в сусідніх колонках.
  it("lists category deltas against the previous month", async () => {
    const now = Math.floor(KYIV.getTime() / 1000);
    const mayTs = Math.floor(new Date("2026-05-01T09:00:00Z").getTime() / 1000);
    const fetchMonth = vi
      .fn()
      .mockResolvedValue([mkTx("prev", -20_000, mayTs)]);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({ realTx: [mkTx("cur", -30_000, now)], fetchMonth })}
          storage={buildStorage()}
        />,
      );
    });
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Цей")).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    // 200 ₴ у травні → 300 ₴ у червні: +100 ₴, а не «+50 %».
    expect(table).toHaveTextContent(/\+100/);
    expect(table).not.toHaveTextContent("%");
  });

  // Р15: рівень заощаджень і план проти факту.
  it("shows the savings rate and the savings plan next to the fact", async () => {
    const now = Math.floor(KYIV.getTime() / 1000);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({
            realTx: [mkTx("inc", 4_200_000, now), mkTx("exp", -284_040, now)],
          })}
          storage={{ ...buildStorage(), monthlyPlan: { savings: "30000" } }}
        />,
      );
    });
    expect(
      await screen.findByText(/Лишилось 93\s?% доходу/),
    ).toBeInTheDocument();
    expect(screen.getByText(/План відкласти/)).toHaveTextContent(/30\s?000/);
    expect(screen.getByText(/План відкласти/)).not.toHaveTextContent(
      /39\s?160/,
    );
  });

  // План фінплану діє лише на поточний місяць.
  it("does not compare the current savings plan against a past month", async () => {
    const mayTs = Math.floor(new Date("2026-05-01T09:00:00Z").getTime() / 1000);
    const fetchMonth = vi
      .fn()
      .mockResolvedValue([
        mkTx("inc", 4_200_000, mayTs),
        mkTx("exp", -284_040, mayTs),
      ]);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({ fetchMonth })}
          storage={{ ...buildStorage(), monthlyPlan: { savings: "30000" } }}
        />,
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Попередній місяць" }));
    expect(
      await screen.findByText(/Лишилось 93\s?% доходу/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/План відкласти/)).not.toBeInTheDocument();
  });

  it("says «Немає з чим порівняти» when the prior month has no records at all", async () => {
    const now = Math.floor(KYIV.getTime() / 1000);
    const fetchMonth = vi.fn().mockResolvedValue([]);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({ realTx: [mkTx("cur", -10000, now)], fetchMonth })}
          storage={buildStorage()}
        />,
      );
    });
    await waitFor(() => {
      expect(screen.getByText(/^Немає з чим порівняти/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  // ── Періоди (спека finyk-analytics-v3, Р5) ────────────────────────────

  async function choosePeriod(kind: string) {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Обрати період/ }));
    });
    await act(async () => {
      fireEvent.click(screen.getByText(kind));
    });
  }

  it("каже, з якої дати є дані, коли база порівняння неповна (Р5.5)", async () => {
    const now = Math.floor(KYIV.getTime() / 1000);
    const mayTs = Math.floor(new Date("2026-05-12T09:00:00Z").getTime() / 1000);
    const fetchMonth = vi.fn().mockResolvedValue([mkTx("prev", -30000, mayTs)]);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({ realTx: [mkTx("cur", -10000, now)], fetchMonth })}
          storage={buildStorage()}
        />,
      );
    });
    expect(
      await screen.findByText(
        /^Немає з чим порівняти: дані лише з 12 травня 2026/,
      ),
    ).toBeInTheDocument();
    // Ні відсотків, ні дельт категорій від обрізаної бази.
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it("рік без попереднього року показує чесний стан, а не 0 %", async () => {
    const now = Math.floor(KYIV.getTime() / 1000);
    const fetchMonth = vi.fn().mockResolvedValue([]);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({ realTx: [mkTx("cur", -10000, now)], fetchMonth })}
          storage={buildStorage()}
        />,
      );
    });
    await choosePeriod("Рік");
    expect(screen.getByText("Підсумок року")).toBeInTheDocument();
    expect(screen.getByLabelText("Наступний рік")).toBeDisabled();
    expect(
      await screen.findByText(
        /^Немає з чим порівняти: дані лише з 15 червня 2026/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    // Порівняння поточного року йде тими ж днями торік: січень-червень 2025.
    expect(fetchMonth).toHaveBeenCalledWith(2025, 0);
    expect(fetchMonth).toHaveBeenCalledWith(2025, 5);
    expect(fetchMonth).not.toHaveBeenCalledWith(2025, 6);
  });

  it("показує прогрес догрузки року замість мовчазно неповних сум", async () => {
    const fetchMonth = vi.fn(() => new Promise<Transaction[]>(() => {}));
    await act(async () => {
      render(
        <Analytics mono={buildMono({ fetchMonth })} storage={buildStorage()} />,
      );
    });
    // На місяці догрузка коротка (2 місяці), рядка прогресу немає.
    expect(screen.queryByText(/Завантажую історію/)).not.toBeInTheDocument();
    await choosePeriod("Рік");
    // Січень-червень 2026, січень-червень 2025 і грудень 2024; червень 2026
    // поточний і приходить з `realTx`.
    expect(screen.getByText(/Завантажую історію/)).toHaveTextContent(
      "Завантажую історію: 1 з 13 місяців",
    );
  });

  it("тиждень гортається тижнями і не йде в майбутнє", async () => {
    await act(async () => {
      render(<Analytics mono={buildMono()} storage={buildStorage()} />);
    });
    await choosePeriod("Тиждень");
    expect(screen.getByLabelText("Наступний тиждень")).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Попередній тиждень"));
    });
    expect(screen.getByLabelText("Наступний тиждень")).not.toBeDisabled();
  });

  it("діапазон 10 днів порівнюється з попередніми 10 днями", async () => {
    const at = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);
    const fetchMonth = vi
      .fn()
      .mockResolvedValue([
        mkTx("in", -20_000, at("2026-05-25T09:00:00Z")),
        mkTx("before", -50_000, at("2026-05-15T09:00:00Z")),
      ]);
    await act(async () => {
      render(
        <Analytics
          mono={buildMono({
            realTx: [mkTx("cur", -30_000, at("2026-06-05T09:00:00Z"))],
            fetchMonth,
          })}
          storage={buildStorage()}
        />,
      );
    });
    await choosePeriod("Діапазон");
    fireEvent.change(screen.getByLabelText("Від"), {
      target: { value: "2026-06-01" },
    });
    fireEvent.change(screen.getByLabelText("До"), {
      target: { value: "2026-06-10" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Показати" }));
    });
    expect(screen.getByText("Підсумок періоду")).toBeInTheDocument();
    expect(
      await screen.findByText("Порівняння з попереднім періодом"),
    ).toBeInTheDocument();
    // 22-31 травня: лише «in» (200 ₴); «before» від 15 травня поза вікном.
    const table = await screen.findByRole("table");
    expect(table).toHaveTextContent(/\+100/);
  });
});

describe("Analytics: порожні стани й URL (звіт 2026-11-29)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(KYIV);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    localStorage.clear();
  });

  function Probe() {
    const location = useLocation();
    const navigate = useNavigate();
    return (
      <div>
        <output data-testid="search">{location.search}</output>
        <button type="button" onClick={() => navigate(-1)}>
          probe-back
        </button>
      </div>
    );
  }

  const onConnectBank = vi.fn();
  function renderRouted(
    entry = "/finyk/analytics",
    storage: AnalyticsProps["storage"] = buildStorage(),
  ) {
    return render(
      <MemoryRouter initialEntries={[entry]}>
        <Probe />
        <Analytics
          mono={buildMono()}
          storage={storage}
          onConnectBank={onConnectBank}
        />
      </MemoryRouter>,
    );
  }

  it("поточний місяць без витрат: розрізнення в заголовку, кнопка підключення Monobank не чіпає URL", async () => {
    await act(async () => {
      renderRouted("/finyk/analytics?p=month&from=2026-06-01&tag=t");
    });
    // `EmptyState compact` ховає опис, тож текст стоїть у ЗАГОЛОВКУ.
    expect(
      screen.getAllByText("Цього місяця витрат ще немає.").length,
    ).toBeGreaterThan(0);
    const before = screen.getByTestId("search").textContent;
    fireEvent.click(
      screen.getByRole("button", { name: "Підключити Monobank" }),
    );
    expect(onConnectBank).toHaveBeenCalledTimes(1);
    // Оверлей відкриває власник без навігації: параметри періоду на місці.
    expect(screen.getByTestId("search").textContent).toBe(before);
  });

  it("порожній поточний місяць: одна дія «Додати витрату»", async () => {
    const onAddExpense = vi.fn();
    await act(async () => {
      render(
        <MemoryRouter>
          <Analytics
            mono={buildMono()}
            storage={buildStorage()}
            onAddExpense={onAddExpense}
          />
        </MemoryRouter>,
      );
    });
    expect(screen.getAllByText("Цього місяця витрат ще немає.")).toHaveLength(
      1,
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати витрату" }));
    expect(onAddExpense).toHaveBeenCalledTimes(1);
  });

  it("минулий місяць без витрат: «За цей період витрат немає», без Monobank", async () => {
    await act(async () => {
      renderRouted();
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Попередній місяць"));
    });
    expect(
      screen.getAllByText("За цей період витрат немає.").length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/Цього місяця витрат ще немає/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Підключити Monobank" }),
    ).toBeNull();
  });

  it("порожньо через фільтр: «За цим фільтром нічого немає» і «Скинути фільтр»", async () => {
    const manualExpenses = [
      {
        id: "a",
        amount: 200,
        date: "2026-06-10T10:00:00.000Z",
        category: "food",
      },
    ];
    await act(async () => {
      renderRouted(
        "/finyk/analytics",
        buildStorage({
          manualExpenses: manualExpenses as unknown as NonNullable<
            AnalyticsProps["storage"]["manualExpenses"]
          >,
        }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: /^only-vacation/ }));
    expect(
      screen.getAllByText("За цим фільтром нічого немає.").length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/Цього місяця витрат ще немає/)).toBeNull();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Скинути фільтр" })[0]!,
    );
    expect(await screen.findByTestId("category-bars")).toBeInTheDocument();
  });

  it("період і фільтр потрапляють в URL, а «Назад» повертає попередній період", async () => {
    await act(async () => {
      renderRouted();
    });
    expect(screen.getByTestId("search")).toHaveTextContent("");
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Попередній місяць"));
    });
    expect(screen.getByTestId("search")).toHaveTextContent(
      "?p=month&from=2026-05-01",
    );
    await act(async () => {
      fireEvent.click(screen.getByText("probe-back"));
    });
    // Назад: адреса чиста, період знову поточний місяць (червень).
    await waitFor(() =>
      expect(screen.getByTestId("search")).toHaveTextContent(/^$/),
    );
    expect(screen.getByLabelText("Наступний місяць")).toBeDisabled();
  });

  it("відкритий на ?p=year&from=… Аналіз стартує з того періоду (стан переживає розмонтування)", async () => {
    await act(async () => {
      renderRouted("/finyk/analytics?p=year&from=2026-01-01");
    });
    expect(screen.getByLabelText("Наступний рік")).toBeInTheDocument();
    // Параметри лишаються на місці й не переписуються.
    expect(screen.getByTestId("search")).toHaveTextContent(
      "?p=year&from=2026-01-01",
    );
  });
});
