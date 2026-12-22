// @vitest-environment jsdom
/**
 * Регресія W4: з увімкненим «Приховати суми» жодна сума не лишається видимою
 * в графіку капіталу, підзаголовках інсайтів, «Можливих підписках» і позиціях
 * чека. Режим читається з SQLite-кешу (`getCachedFinykSqliteState`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../lib/sqliteReader";

const getReceiptMock = vi.fn();
vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return {
    ...actual,
    apiClient: {
      ...actual.apiClient,
      finyk: {
        ...actual.apiClient.finyk,
        getReceipt: (...args: unknown[]) => getReceiptMock(...args),
      },
    },
  };
});

import { NetworthChart } from "./NetworthChart";
import { FinykInsightsBlock } from "./FinykInsightsBlock";
import type { ComponentProps } from "react";
import { RecurringSuggestions as RecurringSuggestionsView } from "./RecurringSuggestions";
import { useRecurringCandidates } from "../hooks/useRecurringCandidates";
import { ReceiptItemsSection } from "./ReceiptItemsSection";
import { __resetBalanceFirstPaintMirrorForTests } from "../lib/balanceVisibility";

/** Як на сторінці: кандидатів рахує хук, блок їх лише показує. */
function RecurringSuggestions({
  transactions,
  excludedTxIds,
  ...rest
}: Omit<ComponentProps<typeof RecurringSuggestionsView>, "candidates"> &
  Parameters<typeof useRecurringCandidates>[0]) {
  const candidates = useRecurringCandidates({ transactions, excludedTxIds });
  return <RecurringSuggestionsView candidates={candidates} {...rest} />;
}

const NOW = new Date(2026, 5, 20, 12, 0, 0);

function tx(id: string, daysAgo: number, amountKop: number): Transaction {
  const ms = NOW.getTime() - daysAgo * 24 * 60 * 60 * 1000;
  return {
    id,
    time: Math.floor(ms / 1000),
    date: new Date(ms).toISOString().slice(0, 10),
    amount: -Math.abs(amountKop),
    description: "Netflix",
    mcc: 4899,
  } as unknown as Transaction;
}
const recurringTxs = [
  tx("n1", 5, 39900),
  tx("n2", 35, 39900),
  tx("n3", 65, 39900),
];

const SERIES = [
  { month: "2026-01", networth: 1499 },
  { month: "2026-02", networth: 125_000 },
  { month: "2026-03", networth: 1_250_000 },
];

afterEach(() => {
  __resetBalanceFirstPaintMirrorForTests();
  clearFinykSqliteCache();
  vi.useRealTimers();
});

describe("NetworthChart: підписи й режим приховування", () => {
  it("відкритий режим: скорочення «1,5 тис. ₴» / «1,25 млн ₴» з пробілом перед ₴", () => {
    const { container } = render(
      <NetworthChart
        data={[
          { month: "2026-01", networth: 1499 },
          { month: "2026-02", networth: 1_250_000 },
        ]}
      />,
    );
    const labels = Array.from(container.querySelectorAll("text")).map(
      (t) => t.textContent,
    );
    expect(labels).toContain("1,5 тис. ₴");
    expect(labels).toContain("1,25 млн ₴");
    expect(container.textContent).not.toMatch(/\d₴/);
  });

  it("мінус типографський, а не дефіс", () => {
    const { container } = render(
      <NetworthChart
        data={[
          { month: "2026-01", networth: -300 },
          { month: "2026-02", networth: 800 },
        ]}
      />,
    );
    expect(container.textContent).toContain("−300 ₴");
    expect(container.textContent).not.toContain("-300");
  });

  it("sr-only список містить точні суми в цілих гривнях", () => {
    render(<NetworthChart data={SERIES} />);
    const summary = document.getElementById("finyk-networth-summary");
    expect(summary?.textContent).toContain("1 499 ₴");
    expect(summary?.textContent).toContain("1 250 000 ₴");
  });

  it("підписи не менші за 12px екрана: розмір задано style, не мертвим атрибутом", () => {
    const { container } = render(<NetworthChart data={SERIES} />);
    for (const t of Array.from(container.querySelectorAll("text"))) {
      expect(t.getAttribute("font-size")).toBeNull();
      expect(Number.parseFloat(t.style.fontSize)).toBeGreaterThanOrEqual(13);
    }
  });

  it("прихований режим: ні підписи, ні sr-only список не містять сум", () => {
    const { container } = render(
      <NetworthChart data={SERIES} showBalance={false} />,
    );
    expect(container.textContent).not.toMatch(/\d{3}|тис\.|млн|₴/);
    expect(container.textContent).toContain("••••");
    expect(container.querySelector("polyline")).not.toBeNull();
    const summary = document.getElementById("finyk-networth-summary");
    expect(summary?.textContent).toBe("Динаміка капіталу. Суми приховано.");
  });
});

describe("FinykInsightsBlock: підзаголовок із сумою", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  const block = () => (
    <MemoryRouter>
      <FinykInsightsBlock
        transactions={recurringTxs}
        budgets={[]}
        txCategories={{}}
        txSplits={{}}
      />
    </MemoryRouter>
  );

  it("показує підзаголовок із сумою, коли режим вимкнено", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: true });
    render(block());
    expect(screen.getByText(/щомісяця/)).toBeInTheDocument();
  });

  it("у прихованому режимі суми замасковані, текст без сум лишається", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    render(block());
    expect(screen.getByText(/Netflix/)).toBeInTheDocument();
    expect(
      screen.getByText(/•••• щомісяця\. Регулярний платіж\?/),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d\s?₴/);
  });
});

describe("RecurringSuggestions: сума кандидата", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it("у прихованому режимі сума замінена маскою", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    render(<RecurringSuggestions transactions={recurringTxs} defaultOpen />);
    expect(screen.getByText(/щомісяця/)).toBeInTheDocument();
    expect(document.body.textContent).toContain("••••");
    expect(document.body.textContent).not.toMatch(/399/);
  });

  it("у відкритому режимі сума видна", () => {
    __setFinykSqliteStateCacheForTests({ showBalance: true });
    render(<RecurringSuggestions transactions={recurringTxs} defaultOpen />);
    expect(document.body.textContent).toMatch(/399/);
    fireEvent.click(screen.getByText("Можливі підписки"));
  });
});

describe("ReceiptItemsSection: позиції чека", () => {
  const data = {
    receipt: {
      id: 1,
      source: "dps",
      fiscalNum: "4000123456",
      store: "Сільпо",
      storeTaxId: null,
      purchasedAt: "2026-08-17T10:00:00.000Z",
      totalKopiykas: 9000,
      items: [
        {
          id: 1,
          receiptId: 1,
          position: 1,
          name: "Хліб",
          qty: 2,
          priceKopiykas: 3000,
          sumKopiykas: 6000,
        },
      ],
      link: { txKind: "manual", txRef: "expense-1" },
      createdAt: "2026-08-17T10:00:01.000Z",
      updatedAt: "2026-08-17T10:00:01.000Z",
    },
  };

  function renderSection() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={client}>
        <ReceiptItemsSection receiptId={1} />
      </QueryClientProvider>,
    );
  }

  it("у прихованому режимі ціна й сума позиції замасковані", async () => {
    __setFinykSqliteStateCacheForTests({ showBalance: false });
    getReceiptMock.mockResolvedValue(data);
    renderSection();
    await waitFor(() => expect(screen.getByText("Хліб")).toBeInTheDocument());
    expect(document.body.textContent).toContain("••••");
    expect(document.body.textContent).not.toMatch(/30|60/);
  });

  it("у відкритому режимі суми видно", async () => {
    __setFinykSqliteStateCacheForTests({ showBalance: true });
    getReceiptMock.mockResolvedValue(data);
    renderSection();
    await waitFor(() => expect(screen.getByText("Хліб")).toBeInTheDocument());
    expect(document.body.textContent).toMatch(/60/);
  });
});
